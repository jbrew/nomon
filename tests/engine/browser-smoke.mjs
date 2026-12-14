// Real page, real Keyboard, fixed HTTP prediction responses. No live LM required.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const {chromium}=await import(process.env.QUICKCLICK_PLAYWRIGHT || 'playwright');
const root=fileURLToPath(new URL('../../',import.meta.url));
const mime={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css','.wav':'audio/wav','.svg':'image/svg+xml'};
const server=http.createServer(async(req,res)=>{
 try{
  const name=path.resolve(root,'.'+decodeURIComponent(new URL(req.url,'http://localhost').pathname));
  if(!name.startsWith(root))throw Error('outside root');
  const body=await fs.readFile(name);res.writeHead(200,{'Content-Type':mime[path.extname(name)]||'application/octet-stream'});res.end(body);
 }catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
 browser=await chromium.launch({headless:true,...(process.env.QUICKCLICK_BROWSER_CHANNEL?{channel:process.env.QUICKCLICK_BROWSER_CHANNEL}:{})});
 const page=await browser.newPage({viewport:{width:1400,height:1000}});
 page.setDefaultTimeout(10000);
 const errors=[],requests=[];
 let predictionGate;
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('https://code.jquery.com/**',route=>route.fulfill({body:'',contentType:'text/javascript'}));
 await page.route('https://api.imagineville.org/**',async route=>{
  await predictionGate;
  const input=route.request().postDataJSON();requests.push(input);
  const n=input.distribs.length;
  return route.fulfill({json:{prefix:[{text:'cats',logprob:-0.1},{text:'dog',logprob:-0.2},{text:'apple',logprob:-0.3}],
   best:n?[{text:'a'.repeat(n),logprob:-0.1}]:[]}});
 });
 // Letters come from Keith's server too, in its own format ("text", "<sp>"). Registered last, so it's matched first.
 await page.route('https://api.imagineville.org/character/**',route=>route.fulfill({json:{results:[...'abcdefghijklmnopqrstuvwxyz',"'",'<sp>'].map(text=>({text,logProb:Math.log(1/27)}))}}));
 const origin=`http://127.0.0.1:${server.address().port}`;
 await page.goto(`${origin}/html/oneclick.html?theme=classic`);
 console.log('Page loaded');
 await page.evaluate(async()=>{
  const module=await import('/js/oneclick/browser.mjs');
  window.testKeyboard=module.keyboard;clearInterval(module.animationTimer);
  module.keyboard.audio_checkbox.checked=false;
 });
 await page.waitForFunction(()=>window.testKeyboard.full_init);
 console.log('Engine ready');
 await page.keyboard.press('Space'); // dismiss introduction (must not enter an observation)
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.observations.length),0);
 await page.keyboard.press('Space');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.word_response_complete && testKeyboard.engine_snapshot.observations.length===1);
 const one=await page.evaluate(()=>testKeyboard.engine_snapshot);
 assert.equal(one.formatted_observations[0].distrib.length,27);
 assert.ok(one.valid_word_indices.includes(81));assert.ok(one.valid_word_indices.includes(84));
 assert.equal(requests.at(-1).distribs.length,1);
 async function aimAt(id){
  await page.evaluate(id=>{
   const s=testKeyboard.engine_snapshot;
   // Generate explicit frames as the browser does; keep time under test control.
   const ticks=(Math.floor(s.words.num_divs_time/2)-s.words.phases[id]+s.words.num_divs_time)%s.words.num_divs_time;
   let time=Math.max(s.words.latest_time,s.letters.latest_time);
   for(let i=0;i<ticks;i++){
    time+=0.04;testKeyboard.now=()=>time;testKeyboard.animate();
   }
   const w=testKeyboard.engine_snapshot.words;
   const pressTime=w.latest_time+w.period/2-w.phases[id]*w.period/w.num_divs_time;
   testKeyboard.now=()=>pressTime;
  },id);
 }
 await aimAt(81);await page.keyboard.press('Enter');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.typed==='a ' && testKeyboard.engine_snapshot.word_response_complete);
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.delay_model.n_samples),1);
 assert.match(await page.locator('#output_textbox').innerText(),/a/);
 await aimAt(85);await page.keyboard.press('Enter');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.typed==='' && testKeyboard.engine_snapshot.word_response_complete);
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.delay_model.n_samples),0);
 // Midword Undo clears observations, preserving committed text.
 await page.keyboard.press('Space');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.observations.length===1 && testKeyboard.engine_snapshot.word_response_complete);
 await aimAt(85);await page.keyboard.press('Enter');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.observations.length===0 && testKeyboard.engine_snapshot.word_response_complete);
 console.log('Click, commit and Undo checks passed');
 const beforeSpeed=await page.evaluate(()=>testKeyboard.engine_snapshot.words.period);
 await page.locator('#speed_slider').evaluate(input=>{input.value='20';input.dispatchEvent(new Event('input'));});
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.letters.period),0.84);
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.words.period),beforeSpeed);
 await page.setViewportSize({width:1100,height:850});
 // Wait for the actual resize handler, then inspect deterministic reflow and drawing.
 await page.waitForFunction(()=>testKeyboard.keygrid_canvas.window_width===window.innerWidth);
 const rendered=await page.evaluate(()=>{
  const k=testKeyboard;k.now=()=>k.engine_snapshot.words.latest_time+0.04;k.animate();
  const s=k.engine_snapshot;
  return {phases:s.valid_word_indices.map(id=>s.words.phases[id]),
   expected:s.valid_word_indices.map((_,i)=>(Math.floor(i*s.words.num_divs_time/s.valid_word_indices.length)+1)%s.words.num_divs_time),
   clocks:s.valid_word_indices.map(id=>{const c=k.clockgrid.get_clock_for_word_logical_index(id,k.wordgrid);
    return {id,angle:c.angle,expected:s.words.clocks[id].angle,filler:c.filler};})};
 });
 assert.deepEqual(rendered.phases,rendered.expected);
 for(const clock of rendered.clocks){assert.equal(clock.angle,clock.expected);assert.ok(!clock.filler);}
 // Use the same engine and fixed responses with only the Space key.
 await page.route('https://fonts.googleapis.com/**',route=>route.fulfill({body:'',contentType:'text/css'}));
 await page.setViewportSize({width:1280,height:800});
 await page.goto(`${origin}/html/oneclick.html?switch=single`);
 await page.evaluate(async()=>{
  const module=await import('/js/oneclick/browser.mjs');
  window.testKeyboard=module.keyboard;clearInterval(module.animationTimer);
  testKeyboard.audio_checkbox.checked=false;
 });
 await page.waitForFunction(()=>testKeyboard.full_init && testKeyboard.engine_snapshot.word_response_complete);
 async function choose(group){
  await page.evaluate(group=>{
   const k=testKeyboard;
   const now=Math.max(k.engine_snapshot.words.latest_time,k.engine_snapshot.letters.latest_time)+0.04;
   k.now=()=>now;k.animate();
   k.single.start=now-k.single.period*(group==='letters'?0.25:0.75);
   k.single.frame(now);
  },group);
  await page.keyboard.down('Space');
  await page.keyboard.down('Space'); // repeated keydown must not activate the target
  await page.keyboard.up('Space');
  assert.equal(await page.evaluate(()=>testKeyboard.single.group),group);
 }
 await choose('letters');
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.observations.length),0);
 async function aimLetter(target){
  await page.evaluate(target=>{
   const k=testKeyboard, l=k.engine_snapshot.letters, n=l.num_divs_time;
   const phase=target==='words'?l.shortcut.phase:l.phases[target];
   const ticks=Math.round((n/2-phase+n)%n);
   let now=l.latest_time;
   k.now=()=>now;
   for(let i=0;i<ticks;i++){now+=l.period/n;k.animate();}
  },target);
 }
 await aimLetter(0);
 await page.keyboard.press('Space');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.word_response_complete && testKeyboard.engine_snapshot.observations.length===1);
 assert.equal(await page.evaluate(()=>testKeyboard.single.group),'letters');
 const firstDeadline=await page.evaluate(()=>testKeyboard.single.deadline);
 let release;
 predictionGate=new Promise(resolve=>{release=resolve;});
 await aimLetter(1);
 await page.keyboard.press('Space');
 assert.equal(await page.evaluate(()=>testKeyboard.single.group),'letters');
 assert.ok(await page.evaluate(()=>testKeyboard.single.deadline)>firstDeadline);
 await aimLetter('words');
 await page.keyboard.press('Space');
 await page.keyboard.press('Space');
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.observations.length),2);
 assert.equal(await page.evaluate(()=>testKeyboard.single.group),'words');
 // A response slower than the normal selection window still leaves three turns.
 await page.evaluate(()=>{
  const k=testKeyboard, later=k.now()+15;
  k.now=()=>later;k.animate();
 });
 assert.equal(await page.evaluate(()=>testKeyboard.single.group),'words');
 release();
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.word_response_complete && testKeyboard.engine_snapshot.observations.length===2);
 assert.ok(await page.evaluate(()=>{
  const k=testKeyboard;k.animate();
  return k.single.deadline-k.now() >= 3*k.engine_snapshot.words.period-1e-6;
 }));
 await aimAt(81);await page.keyboard.press('Space');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.typed==='aa ' && testKeyboard.engine_snapshot.word_response_complete);
 assert.equal(await page.evaluate(()=>testKeyboard.single.group),null);
 await choose('letters');
 await page.evaluate(()=>{
  const k=testKeyboard, end=k.single.deadline;
  k.now=()=>end+0.01;k.animate();
 });
 assert.equal(await page.evaluate(()=>testKeyboard.single.group),null);
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.typed),'aa ');
 await choose('words');
 await aimAt(85);await page.keyboard.press('Space');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.typed==='' && testKeyboard.engine_snapshot.word_response_complete);
 await page.evaluate(()=>testKeyboard.animate());
 await page.evaluate(()=>{
  const k=testKeyboard;
  k.last_press_time=k.now()-11;k.animate();
 });
 await choose('words');
 await aimAt(86);await page.keyboard.press('Space');
 await page.waitForFunction(()=>testKeyboard.settings.open && testKeyboard.engine_snapshot.word_response_complete);
 // Choosing Done just before the Settings idle limit counts as activity.
 const beforeDone=await page.evaluate(()=>{
  testKeyboard.settings.last_press-=19;
  return performance.now()/1000;
 });
 await choose('words');
 assert.ok(await page.evaluate(()=>testKeyboard.settings.last_press)>=beforeDone);
 await page.keyboard.press('Space');
 assert.equal(await page.evaluate(()=>testKeyboard.settings.open),false);
 console.log('Single switch passed: sticky letters, Words shortcut, Settings, delayed response, group choice, repeat, letter, word, timeout and Undo.');
 if(process.env.QUICKCLICK_SCREENSHOT)await page.screenshot({path:process.env.QUICKCLICK_SCREENSHOT});
 await page.locator('#switch-bar a').focus();
 await page.keyboard.press('Enter');
 await page.waitForURL(url=>!url.searchParams.has('switch'),{timeout:3000});
 await page.locator('#instructions-overlay').waitFor({state:'visible'});
 assert.deepEqual(errors,[]);
 console.log(`Browser smoke passed: ${requests.length} prediction requests; Space, BEST commit, both Undo modes, speed, resize and rendered clock angles.`);
}finally{
 if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));
}
