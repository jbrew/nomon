import {checkRowColumn} from './rowcol-browser.mjs';
// Real page, real Keyboard, fixed WebSocket and legacy HTTP prediction responses. No live LM required.
import {checkSingleSwitch} from './single-switch-browser.mjs';
import {checkHoldSwitch} from './hold-switch-browser.mjs';
import {checkLeftPredictions} from './left-predictions-browser.mjs';
import {checkEow} from './eow-browser.mjs';
import {checkSpin} from './spin-browser.mjs';
import assert from 'node:assert/strict';
import {simulatePhrase} from '../../scripts/simulate-phrase.mjs';
import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const {chromium}=await import(process.env.QUICKCLICK_PLAYWRIGHT || 'playwright');
const root=fileURLToPath(new URL('../../',import.meta.url));
const mime={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html','.css':'text/css','.wav':'audio/wav','.svg':'image/svg+xml'};
const requestedModules = new Set();
// Check what Chrome fetched, including re-exports and the lazy experiment module.
// An independent cache entry under an old or unversioned URL must fail the test.
async function checkModuleURLs(page) {
 const html = await fs.readFile(path.join(root,'html',page),'utf8');
 const entry = html.match(/type="module" src="(\.\.\/js\/[^"]+)"/)[1];
 const {imports} = JSON.parse(html.match(/type="importmap">([^<]+)<\/script>/)[1]);
 const urls = [entry,...Object.values(imports)].map(src=>new URL(src,'http://localhost/html/'+page));
 const version = urls[0].searchParams.get('v');
 assert.ok(version, page+' needs a versioned entry point');
 for (const url of urls) assert.equal(url.search,'?v='+version,url.pathname);
 assert.deepEqual(requestedModules,new Set(urls.map(url=>url.pathname+url.search)),page+' module URLs');
 console.log(page,requestedModules.size,'versioned modules loaded',version);
 requestedModules.clear();
}
const server=http.createServer(async(req,res)=>{
 try{
  const url = new URL(req.url,'http://localhost');
  if (/^\/js\/.*\.m?js$/.test(url.pathname)) requestedModules.add(url.pathname+url.search);
  const name=path.resolve(root,'.'+decodeURIComponent(url.pathname));
  if(!name.startsWith(root))throw Error('outside root');
  const body=await fs.readFile(name);res.writeHead(200,{'Content-Type':mime[path.extname(name)]||'application/octet-stream'});res.end(body);
 }catch{res.writeHead(404);res.end();}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const alphabet = Array.from("abcdefghijklmnopqrstuvwxyz'");
const wsURL = 'wss://textslinger.imagineville.org:8443/api/v1/ws';

async function mockTextSlinger(page, model, requests, wordList) {
 const state = {connections: 0, holdNext: false, release: null, disconnectNext: false};
 await page.routeWebSocket(wsURL, socket => {
  state.connections++;
  socket.send(JSON.stringify({version: 1, type: 'ready'}));
  socket.onMessage(raw => {
   const request = JSON.parse(raw);
   assert.equal(request.model, model);
   function reply(data) {
    socket.send(JSON.stringify({request_id: request.request_id, revision: request.revision, status: 'ok', data}));
   }
   requests.push(request);
   assert.equal(request.operation, 'words');
   const complete = request.lane === 'eow-complete';
   const spin = request.lane.startsWith('spin-');
   const exact = complete || (spin && request.lane !== 'spin-0');
   const mixed = spin && !exact && request.input_events.length > 0;
   assert.equal(request.nbest, exact ? 7 : 200);
   assert.deepEqual(request.word_config, {beam_best: 8, max_active_hypotheses: 320});
   assert.deepEqual(request.input_channel, {complete_prior: exact ? 1 : spin && !mixed ? 0 : 0.5, channel_insertion_probability: 0,
    channel_deletion_probability: 0, uniform_mixture_probability: 0});
   assert.deepEqual(request.word_spelling_characters, alphabet);
   if (state.disconnectNext) {
    state.disconnectNext = false;
    socket.close({code: 1001, reason: 'Reconnect test'});
    return;
   }
   const clicks = request.input_events.length;
   const words = wordList ? wordList(request) : ['cats', 'dog', 'apple', 'a'.repeat(clicks)].filter(Boolean);
   const sendWords = () => reply({words: {evidence: {removed_event_log_scale: 0}, predictions: words.map((word, i) =>
    ({word, probability: {log_retained_joint_mass: -i - 0.1}}))}});
   if (state.failLane === request.lane) {
    state.failLane = null;
    socket.send(JSON.stringify({request_id:request.request_id,revision:request.revision,status:'invalid_request'}));
   } else if (complete && state.failComplete) {
    state.failComplete = false;
    socket.send(JSON.stringify({request_id:request.request_id,revision:request.revision,status:'timeout'}));
   } else if (complete && state.holdComplete) {
    state.holdComplete = false;
    state.releaseComplete = sendWords;
   } else if (state.holdNext) {
    state.holdNext = false;
    state.release = sendWords;
   } else sendWords();
  });
 });
 return state;
}

async function aimAt(page, id, group = 'words'){
  await page.evaluate(({id, group})=>{
   const s=testKeyboard.engine_snapshot;
   // Generate explicit frames as the browser does; keep time under test control.
   const g=s[group];
   const ticks=(Math.floor(g.num_divs_time/2)-g.phases[id]+g.num_divs_time)%g.num_divs_time;
   let time=Math.max(s.words.latest_time,s.letters.latest_time);
   for(let i=0;i<ticks;i++){
    time+=0.04;testKeyboard.now=()=>time;testKeyboard.animate();
   }
   const w=testKeyboard.engine_snapshot[group];
   const pressTime=w.latest_time+w.period/2-w.phases[id]*w.period/w.num_divs_time;
   testKeyboard.now=()=>pressTime;
  },{id, group});
 }

async function checkKeyboard(browser, mode, experiment = false) {
 const page=await browser.newPage({viewport:{width:1400,height:1000}});
 page.setDefaultTimeout(10000);
 const errors=[],requests=[];
 const legacy = mode === 'legacy';
 const socket = await mockTextSlinger(page, mode, requests);
 page.on('pageerror',error=>errors.push(error.message));
 await page.route('https://code.jquery.com/**',route=>route.fulfill({body:'',contentType:'text/javascript'}));
 await page.route('https://api.imagineville.org/**',route=>{
  const input=route.request().postDataJSON();requests.push(input);
  const n=input.distribs.length;
  return route.fulfill({json:{prefix:[{text:'cats',logprob:-0.1},{text:'dog',logprob:-0.2},{text:'apple',logprob:-0.3}],
   best:n?[{text:'a'.repeat(n),logprob:-0.1}]:[]}});
 });
 const origin=`http://127.0.0.1:${server.address().port}`;
 const query = {subword: '', ngram: '&model=ngram&letterModel=trigram&uniformWeight=0.05',
  legacy: '&api=legacy&letterModel=bad&uniformWeight=1.1'}[mode];
 const url = `${origin}/html/oneclick.html?theme=classic${query}`;
 if (experiment) {
  await page.goto(url + '&experiment=1&phrase_id=test-1&seed=7');
  await page.waitForFunction(() => !!document.getElementById('experiment-setup')?.onsubmit);
  await page.locator('[name=reference]').fill('An');
  await page.locator('#experiment-setup button').click();
  await page.waitForURL(url => url.searchParams.get('reference') === 'An');
 } else {
  await page.goto(url);
 }
 console.log('Page loaded');
 await page.evaluate(async()=>{
  const module=await import(document.getElementById('quickclick-module').src);
  window.testKeyboard=module.keyboard;clearInterval(module.animationTimer);
  module.keyboard.audio_checkbox.checked=false;
 });
 await page.waitForFunction(()=>window.testKeyboard.full_init);
 console.log('Engine ready');
 assert.equal(await page.locator('#experiment-panel').isVisible(), experiment);
 if (experiment) assert.equal(await page.locator('#trial-reference').textContent(), 'an');
 assert.equal(await page.locator('#prediction-model').textContent(), mode);
 assert.ok(await page.locator('#prediction-metrics').isVisible());
 const firstLatency = await page.locator('#latency-mean').textContent();
 assert.match(firstLatency, /^\d+$/);
 assert.equal(await page.locator('#latency-max').textContent(), firstLatency);
 await page.keyboard.press('Space'); // dismiss introduction (must not enter an observation)
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.observations.length),0);
 assert.equal(await page.evaluate(()=>testKeyboard.wordgrid.clocks[0].filler),true);
 await page.keyboard.press('Space');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.word_response_complete && testKeyboard.engine_snapshot.observations.length===1);
 const one=await page.evaluate(()=>testKeyboard.engine_snapshot);
 assert.equal(await page.evaluate(()=>testKeyboard.wordgrid.clocks[0].filler),false);
 const meanLatency = Number(await page.locator('#latency-mean').textContent());
 const maxLatency = Number(await page.locator('#latency-max').textContent());
 assert.ok(maxLatency >= meanLatency && maxLatency >= Number(firstLatency));
 assert.equal(one.letter_model, mode === 'ngram' ? 'trigram' : 'hybrid');
 assert.equal(one.uniform_weight, mode === 'ngram' ? 0.05 : 0);
 assert.equal(await page.evaluate(() => performance.getEntriesByType('resource')
  .filter(r => r.name.includes('/hybrid-words.mjs')).length), mode === 'ngram' ? 0 : 1);
 assert.equal(one.formatted_observations[0].distrib.length,27);
 assert.ok(one.valid_word_indices.includes(81));assert.ok(one.valid_word_indices.includes(84));
 if (legacy) {
  assert.equal(socket.connections, 0);
  assert.equal(requests.at(-1).distribs.length, 1);
 } else {
  assert.equal(requests.length, 2); // Startup and one click
  assert.equal(socket.connections, 1);
  assert.deepEqual(requests[1].input_events[0].alternatives,
   one.formatted_observations[0].distrib.map(({text,logProb}) => ({character:text,log_likelihood:logProb})));
  assert.equal(requests[1].left_context, '');
  assert.deepEqual(one.best_words.map(w=>w.text), ['a']);
  assert.equal(one.words_by_letter.a[0].text, 'cats');
 }
 await aimAt(page, 81);
 const beforeEnter = await page.evaluate(()=>testKeyboard.engine_snapshot);
 await page.keyboard.press('Enter');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.typed==='a ' && testKeyboard.engine_snapshot.word_response_complete);
 if (one.letter_model === 'hybrid') {
  assert.ok(await page.evaluate(() => {
   const {clockgrid,engine_snapshot:s} = testKeyboard;
   return s.letters.clocks.every(c => clockgrid.clocks[clockgrid.get_letter_clock_index(c.id)].angle === c.angle);
  }));
 }
 if (experiment) {
  const report = await page.evaluate(()=>quickClickExperiment.report());
  assert.equal(report.output, 'a');
  assert.equal(report.model, mode);
  assert.equal(report.ready_ms >= 0, true);
  assert.equal(report.phrase_id, 'test-1');
  assert.deepEqual(report.actions.map(a=>a.key), ['space', 'enter']);
  assert.equal(report.schema_version, 2);
  assert.deepEqual(report.actions.map(a=>a.pending_letters_before), [0,1]);
  const menu = report.actions[1].enter_clocks;
  assert.equal(report.actions[1].enter_clock_count, beforeEnter.valid_word_indices.length);
  assert.deepEqual(menu.map(c=>[c.id,c.label,c.phase]), beforeEnter.valid_word_indices.map(id=>{
   const c = beforeEnter.words.clocks[id];
   return [id,c.label,c.phase];
  }));
  assert.equal(menu.find(c=>c.id===81).kind,'whole_word');
  assert.equal(menu.find(c=>c.id===84).kind,'literal');
  assert.equal(menu.at(-1).kind,'undo');
  assert.equal(report.summary.enter_clocks.mean_enter,menu.length);
  assert.equal(report.summary.enter_clocks.mean_time,null);
  assert.equal(report.summary.baseline_presses, 3);
  assert.equal(report.summary.character_errors, 1);
  assert.equal(report.summary.cer, 0.5);
  assert.equal(report.summary.wer, 1);
  assert.ok(Math.abs(report.summary.keystroke_savings_pct - 100/3) < 1e-8);
  assert.equal(report.summary.word_latency.count, 2);
  assert.equal(report.requests.filter(r=>r.action===0).length, 1);
  assert.equal(report.letter_model, one.letter_model);
  assert.equal(report.uniform_weight, one.uniform_weight);
  if (one.letter_model === 'hybrid') assert.deepEqual([report.letter_phase,report.phase_seed],['shuffle','7']);
 }
 const messages = await page.consoleMessages();
 const committedRequest = messages.find(message => message.text().startsWith(`[QuickClick ${mode} #`) &&
  message.text().endsWith('left context "a "'));
 assert.ok(committedRequest, 'The request log preserves the committed context and trailing space');
 const label = await committedRequest.args()[0].jsonValue();
 const reply = messages.find(message => message.text().startsWith(label + ' top word predictions'));
 assert.ok(reply, 'The word predictions are logged with the matching request ID');
 const words = ['cats', 'dog', 'apple'];
 assert.deepEqual(await reply.args()[2].jsonValue(), legacy ? {completions: words, wholeWords: []} : words);
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.delay_model.n_samples),1);
 assert.match(await page.locator('#output_textbox').innerText(),/a/);
 if (!legacy) {
  assert.equal(requests.at(-1).left_context, 'a ');
  assert.deepEqual(requests.at(-1).input_events, []);
 }
 await aimAt(page, 85);await page.keyboard.press('Enter');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.typed==='' && testKeyboard.engine_snapshot.word_response_complete);
 assert.equal(await page.evaluate(()=>testKeyboard.wordgrid.clocks[0].filler),true);
 assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.delay_model.n_samples),0);
 // Midword Undo clears observations, preserving committed text.
 await page.keyboard.press('Space');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.observations.length===1 && testKeyboard.engine_snapshot.word_response_complete);
 await aimAt(page, 85);await page.keyboard.press('Enter');
 await page.waitForFunction(()=>testKeyboard.engine_snapshot.observations.length===0 && testKeyboard.engine_snapshot.word_response_complete);
 assert.equal(await page.evaluate(()=>testKeyboard.wordgrid.clocks[0].filler),true);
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
 if(process.env.QUICKCLICK_SCREENSHOT)await page.screenshot({path:process.env.QUICKCLICK_SCREENSHOT});
 if (!legacy) {
  // Reverse two replies, then close the connection with an outstanding third click.
  socket.holdNext = true;
  await page.keyboard.press('Space');
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>testKeyboard.engine_snapshot.best_words[0]?.text === 'aa');
  socket.release();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.best_words[0].text), 'aa');
  socket.disconnectNext = true;
  await page.keyboard.press('Space');
  await page.waitForFunction(()=>testKeyboard.engine_snapshot.best_words.some(word=>word.text==='aaa'));
  assert.equal(socket.connections, 2);
  const [interrupted, replay] = requests.slice(-2);
  assert.equal(interrupted.session_id, replay.session_id);
  assert.equal(interrupted.revision, replay.revision);
  assert.notEqual(interrupted.request_id, replay.request_id);
  assert.deepEqual(interrupted.input_events, replay.input_events);
 }
 if (experiment) {
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#trial-finish').click()]);
  const report = JSON.parse(await fs.readFile(await download.path(), 'utf8'));
  assert.equal(report.completed, true);
  assert.equal(report.output, '');
  assert.equal(report.actions.filter(a=>a.choice==='Undo').length, 2);
  assert.equal(report.summary.cer, 1);
  assert.ok(report.summary.word_latency.max_ms >= report.summary.word_latency.median_ms);
  if (!legacy) {
   assert.equal(report.requests.filter(r=>r.status==='superseded').length, 1);
   assert.equal(report.requests.filter(r=>r.status==='failed').length, 1);
   assert.equal(report.requests.at(-1).attempt, 2);
  }
  assert.deepEqual(await page.evaluate(()=>quickClickExperiment.finish()), report);
 }
 assert.deepEqual(errors,[]);
 await page.close();
 console.log(`Browser smoke passed (${mode}): ${requests.length} prediction requests; Space, BEST commit, both Undo modes, speed, resize and rendered clock angles.`);
}

async function checkSimulatedRetries(browser) {
 const page = await browser.newPage();
 const requests = [];
 let fullAttempts = 0;
 let correctOn = Infinity;
 let empty = false;
 let nextWords = ['cats'];
 await mockTextSlinger(page, 'subword', requests, request => {
  if (empty && !request.input_events.length) return [];
  if (!request.input_events.length) return nextWords;
  if (request.input_events.length !== 2) return ['cats'];
  fullAttempts++;
  if (fullAttempts === correctOn) return ['an'];
  return empty ? [] : ['at', 'as'];
 });
 await page.route('https://code.jquery.com/**', route => route.fulfill({body:'', contentType:'text/javascript'}));
 async function run(reference, options, layout = 'inline') {
  fullAttempts = 0;
  requests.length = 0;
  await page.goto(`http://127.0.0.1:${server.address().port}/html/oneclick.html?experiment=1&theme=classic&layout=${layout}&reference=${encodeURIComponent(reference)}`);
  return simulatePhrase(page, options);
 }
 // The literal is correct even though the model prefers "at". Commit it immediately.
 const exact = await run('an cats an');
 assert.equal(exact.simulation.selection_policy, 'prediction-then-literal');
 assert.equal(exact.simulation.max_retries_per_word, 2);
 assert.deepEqual(exact.simulation.words.map(w=>w.spelling_attempts), [1, 0, 1]);
 assert.equal(exact.output, 'an cats an');
 assert.equal(exact.summary.presses, 7);
 assert.deepEqual(exact.simulation.words.map(w=>w.outcome), ['target-literal','target-prediction','target-literal']);
 assert.deepEqual(exact.simulation.enter_presses.map(p=>p.intended_id), [84,6,84]);
 assert.ok(exact.simulation.words.every(w=>w.undos===0));
 assert.ok(requests.some(r=>r.left_context === 'an cats '));
 correctOn = 1;
 const duplicate = await run('an');
 assert.equal(duplicate.simulation.words[0].outcome,'target-prediction');
 assert.equal(duplicate.simulation.enter_presses[0].intended_id,81);
 assert.equal(duplicate.actions.at(-1).enter_clocks.filter(c=>c.label==='an').length,2);
 correctOn = Infinity;
 // Deliberately misspell the literal to exercise retries and fallback. Keep Enter precise.
 const misspell = {noiseMs:600, enterNoiseMs:0, seed:'7'};
 const exhausted = await run('an cats an', {...misspell, retries:1});
 assert.equal(exhausted.output, 'at cats at');
 const times = [exhausted.simulation.clock_start_s, ...exhausted.actions.map(a => a.engine_time_s)];
 assert.ok(times.slice(1).every((t, i) => t > times[i]));
 assert.deepEqual(exhausted.simulation.words.map(w=>w.undos), [1, 0, 1]);
 assert.equal(exhausted.summary.presses, 13);
 assert.ok(requests.some(r=>r.left_context === 'at cats '));
 assert.equal(exhausted.actions.filter(a=>a.choice === 'Undo').length, 2);
 for (const a of exhausted.actions) {
  assert.equal(a.enter_clock_count,a.enter_clocks.length);
  assert.equal(a.enter_clocks.some(c=>c.kind==='literal'),a.pending_letters_before>0);
  if (a.key==='enter') assert.ok(a.enter_clocks.some(c=>c.id===a.intended_id));
 }
 assert.deepEqual(exhausted.actions.filter(a=>a.choice==='Undo').map(a=>a.pending_letters_before),[2,2]);
 const threePasses = await run('an cats', misspell);
 assert.equal(threePasses.output,'at cats');
 assert.deepEqual(threePasses.simulation.words.map(w=>w.spelling_attempts), [3, 0]);
 assert.deepEqual(threePasses.simulation.words.map(w=>w.retries), [2, 0]);
 assert.ok(requests.some(r=>r.left_context === 'at '));
 correctOn = 2;
 const recovered = await run('an', {...misspell, retries: 2});
 assert.equal(recovered.output, 'an');
 assert.equal(recovered.simulation.words[0].outcome, 'target-prediction');
 assert.equal(recovered.simulation.words[0].undos, 1);
 correctOn = Infinity;
 const noRetries = await run('an', {retries: 0});
 assert.equal(noRetries.summary.presses, 3);
 assert.equal(noRetries.simulation.words[0].outcome, 'target-literal');
 empty = true;
 const onlyLiteral = await run('an', {retries: 2});
 assert.deepEqual(onlyLiteral.actions[0].enter_clocks,[]);
 assert.equal(onlyLiteral.simulation.words[0].outcome, 'target-literal');
 assert.equal(onlyLiteral.simulation.words[0].undos, 0);
 const literal = await run('an', {...misspell, retries: 2});
 assert.equal(literal.simulation.words[0].outcome, 'literal-fallback');
 assert.equal(literal.simulation.words[0].undos, 2);
 empty = false;
 const shared = await run('an', {noiseSdMs: 65, seed: '7'});
 assert.equal(shared.simulation.noise_ms, 65);
 assert.equal(shared.simulation.enter_noise_ms, 65);
 const precise = await run('an', {noiseSdMs: 65, enterNoiseMs: 0, seed: '7'});
 assert.equal(precise.simulation.noise_ms, 65);
 assert.ok(precise.simulation.enter_presses.every(p => p.jitter_ms === 0));
 const noisy = await run('an cats an', {enterNoiseMs: 1000, seed: '7'});
 const presses = noisy.simulation.enter_presses;
 const selections = noisy.actions.filter(action => action.key === 'enter');
 assert.equal(presses.length, selections.length);
 assert.ok(presses.some(p => p.selected_id !== p.intended_id));
 assert.deepEqual(presses.map(p => p.selected_id), selections.map(a => a.clock_id));
 assert.deepEqual(presses.map(p => p.selected), selections.map(a => a.choice));
 assert.equal(noisy.simulation.words.map(w=>w.committed).filter(Boolean).join(' '), noisy.output);
 assert.ok(noisy.simulation.words.every(w=>w.spelling_attempts <= 3));
 const replay = await run('an cats an', {enterNoiseMs: 1000, seed: '7'});
 assert.deepEqual(replay.simulation.enter_presses, presses);
 // Twice the driver deletes the previous "cats". Each Restore costs
 // a separate timed press and neither counts as a spelling attempt.
 const restored = await run('cats cats', {enterNoiseMs:750,seed:'156'});
 assert.deepEqual(restored.actions.map(a=>a.choice),['cats','Undo','cats','Undo','cats','cats']);
 for (const i of [2,4]) {
  const action = restored.actions[i];
  assert.equal(action.enter_clocks.find(c=>c.id===action.clock_id).kind,'restore');
 }
 assert.deepEqual(restored.actions.map(a=>a.word_index),[0,1,1,1,1,1]);
 assert.equal(restored.output,'cats cats');
 assert.equal(restored.summary.presses,6);
 assert.deepEqual(restored.simulation.words.map(w=>w.undos),[0,2]);
 assert.deepEqual(restored.simulation.words.map(w=>w.spelling_attempts),[0,0]);
 assert.deepEqual(restored.simulation.words.map(w=>w.retries),[0,0]);
 nextWords = ['cats', 'dogs'];
 const chain = await run('cats', {enterNoiseMs:900,seed:'1580',retries:0});
 assert.deepEqual(chain.actions.map(a=>a.choice),['dogs','dogs','Undo','Undo','cats']);
 assert.deepEqual(chain.actions.map(a=>a.typed),['dogs ','dogs dogs ','dogs ','','cats ']);
 assert.equal(chain.simulation.words[0].spelling_attempts,0);
 assert.equal(chain.summary.presses,5);
 assert.equal(chain.output,'cats');
 nextWords = ['cats'];
 for (const layout of ['spin','eow']) {
  const report = await run('an cats', misspell, layout);
  assert.equal(report.layout,layout);
  assert.deepEqual(report.simulation.words.map(w=>w.spelling_attempts),[3,0]);
  assert.deepEqual(report.actions.filter(a=>a.role==='letter').map(a=>a.attempt),[0,0,1,1,2,2]);
  assert.equal(report.actions.filter(a=>a.role==='spell-again').length,layout==='eow' ? 2 : 0);
  assert.equal(report.simulation.words[1].committed,'cats');
 }
 // Simulate a rest before the trial. At sentence start only cats and Settings are active.
 await page.goto(`http://127.0.0.1:${server.address().port}/html/oneclick.html?experiment=1&layout=top&reference=cats`);
 await page.waitForFunction(() => window.quickClickExperiment?.state().ready);
 await page.keyboard.press('Space');
 await page.evaluate(async () => {
  const {keyboard, animationTimer} = await import(document.getElementById('quickclick-module').src);
  clearInterval(animationTimer);
  keyboard.note_press();
  const time = keyboard.last_press_time + 10;
  keyboard.now = () => time;
  keyboard.animate();
 });
 const top = await simulatePhrase(page, {enterNoiseMs: 3000, seed: '298'});
 assert.equal(top.layout, 'top');
 assert.deepEqual(top.actions[0].enter_clocks.map(c=>c.label),['cats','Settings']);
 assert.equal(top.simulation.enter_presses[0].selected, 'Settings');
 assert.equal(top.actions[0].enter_clocks.at(-1).label, 'Settings');
 assert.equal(top.actions[0].enter_clocks.at(-1).kind, 'command');
 assert.ok(top.simulation.settings_exits > 0);
 assert.equal(top.summary.presses, top.actions.length + top.simulation.settings_exits);
 assert.equal(top.output, 'cats');
 await page.close();
 console.log('Simulated literal matches, retry, recovery, per-word reset, ranked fallback and literal fallback passed');
}

async function checkWordsPerLetter(browser) {
 const page = await browser.newPage({viewport: {width: 1440, height: 900}});
 const candidates = ['able', 'about', 'above', 'bake', 'cake'];
 await mockTextSlinger(page, 'subword', [], () => candidates);
 await page.route('https://code.jquery.com/**', route => route.fulfill({body:'', contentType:'text/javascript'}));
 await page.route('https://fonts.googleapis.com/**', route => route.fulfill({body:'', contentType:'text/css'}));
 const url = `http://127.0.0.1:${server.address().port}/html/oneclick.html?experiment=1`;
 for (const [query, count] of [['',1], ['&words=0',1], ['&words=2',2], ['&words=3',3], ['&theme=classic&words=2',2]]) {
  const reference = candidates[count-1];
  await page.goto(url + query + '&reference=' + reference);
  await page.waitForFunction(() => window.quickClickExperiment?.state().ready);
  const layout = await page.evaluate(async () => {
   const {keyboard} = await import(document.getElementById('quickclick-module').src);
   const grid = keyboard.clockgrid;
   const letter = grid.clocks[grid.get_letter_clock_index(0)];
   const clocks = Array.from({length: 3}, (_, i) => grid.clocks[grid.get_word_clock_index(0,i)]);
   return {words: clocks.filter(c => !c.filler).map(c => c.text),
    right: clocks.filter(c => !c.filler).every(c => c.x_pos > letter.x_pos + letter.radius),
    y: clocks.filter(c => !c.filler).map(c => c.y_pos)};
  });
  assert.deepEqual(layout.words, candidates.slice(0,count));
  if (count > 1) {
   assert.equal(layout.right, true);
   assert.ok(layout.y.every((y,i) => !i || y > layout.y[i-1]));
  }
  const report = await simulatePhrase(page);
  assert.equal(report.words_per_letter, count);
  assert.equal(report.output, reference);
  assert.equal(report.summary.presses, 1);
  // The other boxes fill any remaining completion slots.
  assert.deepEqual(report.actions[0].enter_clocks.map(c=>c.label),
   [...candidates.slice(0,count),...candidates.slice(3,6-count)]);
  assert.equal(report.actions[0].enter_clock_count,3);
  assert.equal(report.summary.enter_clocks.mean_time,3);
  assert.equal(report.summary.enter_clocks.midword_share,0);
 }
 await page.close();
}

async function checkSwitchCues(browser) {
 const page = await browser.newPage({viewport:{width:1280,height:820}});
 page.setDefaultTimeout(8000);
 const errors = [], requests = [];
 page.on('pageerror',error => errors.push(error.message));
 const socket = await mockTextSlinger(page,'subword',requests,() => ['coffee','tea','milk','cake','hot','sugar']);
 for (const domain of ['code.jquery.com','fonts.googleapis.com']) {
  await page.route('https://'+domain+'/**',route=>route.fulfill({body:''}));
 }
 const ready = () => page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
 const shot = async name => {
  if (process.env.QUICKCLICK_CUES) await page.screenshot({path:process.env.QUICKCLICK_CUES+'/'+name+'.png'});
 };
 const labels = () => page.evaluate(() => {
  const k=testKeyboard, drawn=[];
  const context=CanvasRenderingContext2D.prototype;
  const fill=context.fillText;
  context.fillText=function(text,...args) {
   drawn.push(text);
   return fill.call(this,text,...args);
  };
  try { k.keygrid.draw_layout(); k.render_word_clocks(); }
  finally { context.fillText=fill; }
  return drawn;
 });
 for (const layout of ['inline','top','top5','top6','likely']) {
  await page.goto(`http://127.0.0.1:${server.address().port}/html/oneclick.html?layout=${layout}&experiment=1&reference=coffee`);
  await page.evaluate(async () => {
   const mod = await import(document.getElementById('quickclick-module').src);
   window.testKeyboard = mod.keyboard;
   clearInterval(mod.animationTimer);
   testKeyboard.audio_checkbox.checked = false;
  });
  await ready();
  await page.keyboard.press('Space');
  const initial=await labels();
  for (const key of ['SPACE','ENTER']) assert.equal(initial.filter(t=>t===key).length,1);
  const dots=await page.evaluate(() => {
   const k=testKeyboard, grid=k.clockgrid;
   k.animate();
   const sample=({x_pos,y_pos,radius,angle,hand_canvas}) => Array.from(hand_canvas.ctx.getImageData(
    x_pos+radius*Math.cos(angle),y_pos+radius*Math.sin(angle),1,1).data).slice(0,3);
   return [sample(grid.clocks[grid.get_letter_clock_index(0)]),
    sample(grid.get_clock_for_word_logical_index(k.valid_word_indices[0],k.wordgrid))];
  });
  assert.deepEqual(dots,[[0,86,255],[36,138,61]]);
  socket.holdNext=true;
  await page.keyboard.press('Space');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>quickClickExperiment.report().actions.length),1);
  assert.ok(await page.evaluate(() => {
   const k=testKeyboard;
   return !k.engine_snapshot.word_response_complete && k.valid_word_indices.every(id=>
    k.clockgrid.get_clock_for_word_logical_index(id,k.wordgrid).inactive);
  }));
  assert.ok(socket.release);
  socket.release();
  await ready();
  assert.ok((await labels()).includes('Undo spelling'));
  await shot(layout+'-spelling');
  const coffee=await page.evaluate(()=>testKeyboard.engine_snapshot.words.clocks.find(c=>c.active&&c.label==='coffee').id);
  await aimAt(page,coffee);
  socket.holdNext=true;
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  assert.equal(await page.evaluate(()=>testKeyboard.typed),'coffee ');
  assert.equal(await page.evaluate(()=>quickClickExperiment.report().actions.length),2);
  assert.ok(socket.release);
  socket.release();
  await ready();
  assert.ok((await labels()).includes('Undo “coffee”'));
  await shot(layout+'-committed');
  await aimAt(page,85);
  await page.keyboard.press('Enter');
  await ready();
  assert.equal(await page.evaluate(()=>quickClickExperiment.report().actions.at(-1).choice),'Undo');
  assert.deepEqual(await page.evaluate(()=>testKeyboard.typed),'');
 }
 assert.deepEqual(errors,[]);
 await page.close();
 console.log('Switch headings, clock colours, contextual Undo and blocked stale selections passed');
}

async function checkTopLayout(browser, layoutName) {
 const top5 = layoutName === 'top5';
 const likely = layoutName === 'likely';
 const ranked = top5 || layoutName === 'top6' || likely;
 const screenshot = process.env[`QUICKCLICK_${layoutName.toUpperCase()}_SCREENSHOT`];
 const page = await browser.newPage({viewport:{width:1440,height:900}});
 page.setDefaultTimeout(10000);
 const errors = [];
 page.on('pageerror',error => errors.push(error.message));
 const predictions = ['there', 'i', 'thanks', 'a', 'throughout', 'this', 'o'];
 if (likely) predictions.push('the','then','their','to','they','that','and','therefore','through','though','together','those');
 await mockTextSlinger(page, 'subword', [], () => predictions);
 await page.route('https://code.jquery.com/**', route => route.fulfill({body:'', contentType:'text/javascript'}));
 await page.route('https://fonts.googleapis.com/**', route => route.fulfill({body:'', contentType:'text/css'}));
 const url = `http://127.0.0.1:${server.address().port}/html/oneclick.html?layout=${layoutName}`;
 await page.goto(url);
 await page.evaluate(async () => {
  const module = await import(document.getElementById('quickclick-module').src);
  window.testKeyboard = module.keyboard;
  clearInterval(module.animationTimer);
  testKeyboard.audio_checkbox.checked = false;
 });
 await page.waitForFunction(() => testKeyboard.full_init);
 await page.keyboard.press('Space');
 async function checkClocks(cardCount, {settings = false, restore = null, undo = true} = {}) {
  const layout = await page.evaluate(() => {
   const {clockgrid, keygrid, engine_snapshot: state, clockface_canvas, clockface_canvas_word} = testKeyboard;
   return {
    rows:keygrid.target_layout.map(row => row.length),
    letters:clockgrid.clocks.map(c => c.text),
    typed:state.typed.trim(),
    settingsDrawn:clockgrid.wordClocks.has(86),
    undoDrawn:clockgrid.wordClocks.has(85),
    words:state.valid_word_indices.map(id => {
     const clock = clockgrid.get_clock_for_word_logical_index(id);
     const positioned = id < 85 ? clock.face_canvas === clockface_canvas && clock.label_pos === 'below'
        && clock.y_pos + 2.1 * clock.radius < keygrid.y_positions[0][0]
        : clock.face_canvas === clockface_canvas_word && clock.x_pos > clockface_canvas_word.screen_width * 0.75;
     return [clock.text, positioned, clock.angle === state.words.clocks[id].angle, clock.x_pos, clock.y_pos];
    })
   };
  });
  assert.deepEqual(layout.rows,[9,9,9]);
  assert.deepEqual(layout.letters,alphabet);
  assert.equal(layout.settingsDrawn,settings);
  assert.equal(layout.undoDrawn,undo);
  assert.ok(layout.words.every(([,inPlace,matched]) => inPlace && matched));
  const undoLabel = cardCount === midWord ? 'Undo spelling' : 'Undo “'+layout.typed+'”';
  const actions = [...(undo ? [undoLabel] : []),...(settings ? ['Settings'] : [])];
  assert.equal(layout.words.length,cardCount + actions.length);
  assert.deepEqual(layout.words.slice(cardCount).map(c => c[0]),actions);
  if (ranked) {
   const cards = layout.words.slice(0,cardCount);
   const count = cardCount === midWord ? cardCount - 1 : cardCount;
   const labels=predictions.slice(0,count);
   if (restore) labels[labels.includes(restore) ? labels.indexOf(restore) : count-1]='Restore “'+restore+'”';
   assert.deepEqual(cards.slice(0,count).map(c => c[0]), labels);
   const rows = new Set(cards.map(c => c[4]));
   assert.equal(rows.size, page.viewportSize().width < 1050 && cards.length > (likely ? 4 : 3) ? 2 : 1);
   for (let i=1; i<cards.length; i++) {
    assert.ok(cards[i][4] > cards[i-1][4] || (cards[i][4] === cards[i-1][4] && cards[i][3] > cards[i-1][3]));
   }
  }
 }
 const atStart = top5 ? 5 : 3;
 const midWord = likely ? 4 : top5 ? 6 : 7;
 async function rest(seconds) {
  await page.evaluate(seconds => {
   const time = testKeyboard.last_press_time + seconds;
   testKeyboard.now = () => time;
   testKeyboard.animate();
  },seconds);
 }
 await page.evaluate(() => testKeyboard.animate());
 await checkClocks(atStart,{undo:false});
 if (screenshot && (layoutName === 'top6' || likely)) await page.screenshot({path:screenshot + '.start.png'});
 await rest(9.9);
 await checkClocks(atStart,{undo:false});
 await rest(10);
 await checkClocks(atStart,{settings:true,undo:false});
 await page.keyboard.press('Space');
 await page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
 await checkClocks(midWord);
 if (screenshot) {
  await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
  await page.screenshot({path:screenshot});
 }
 await page.setViewportSize({width:900,height:850});
 await page.waitForFunction(() => testKeyboard.keygrid_canvas.window_width === 900);
 await checkClocks(midWord);
 if (screenshot) {
  await page.screenshot({path:screenshot + '.narrow.png'});
 }
 await rest(9.9);
 await checkClocks(midWord);
 await rest(10);
 await checkClocks(midWord,{settings:true});
 await aimAt(page,86);
 await page.keyboard.press('Enter');
 assert.equal(await page.locator('.ts-panel').isVisible(),true);
 await page.keyboard.press('Enter');
 assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.observations.length),1);
 await checkClocks(midWord);
 await rest(9.9);
 await checkClocks(midWord);
 await rest(10);
 await checkClocks(midWord,{settings:true});
 const literal = await page.evaluate(() => testKeyboard.engine_snapshot.literal_word.text);
 assert.equal(await page.evaluate(() => testKeyboard.clockgrid.get_clock_for_word_logical_index(84).text), `“${literal}”`);
 await aimAt(page,84);
 await page.keyboard.press('Enter');
 await page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
 assert.equal(await page.evaluate(() => testKeyboard.typed),literal+' ');
 await checkClocks(atStart);
 await aimAt(page,85);
 await page.keyboard.press('Enter');
 await page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
 assert.equal(await page.evaluate(() => testKeyboard.typed),'');
 await checkClocks(atStart,{restore:literal,undo:false});
 const restore = await page.evaluate(() => testKeyboard.engine_snapshot.restore_id);
 assert.equal(await page.evaluate(id=>testKeyboard.clockgrid.get_clock_for_word_logical_index(id).text,restore),
  'Restore “'+literal+'”');
 await aimAt(page,restore);
 await page.keyboard.press('Enter');
 await page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
 assert.equal(await page.evaluate(() => testKeyboard.typed),literal+' ');
 await checkClocks(atStart);
 await aimAt(page,ranked ? 2 : 58);
 await page.keyboard.press('Enter');
 assert.equal(await page.evaluate(() => testKeyboard.typed),literal+' thanks ');
 if (ranked) {
  await page.goto(url + '&experiment=1&reference=z&words=' + (likely ? 4 : 1));
  const report = await simulatePhrase(page, {retries:0});
  assert.equal(report.layout,layoutName);
  assert.equal(report.words_per_letter,null);
  assert.equal(report.likely_count,likely ? 4 : null);
  if (likely) assert.deepEqual(report.actions.map(a=>a.enter_clock_count),[4,6]);
  assert.equal(report.output,'z');
  assert.equal(report.simulation.words[0].outcome,'target-literal');
  assert.equal(report.simulation.enter_presses[0].selected_id,84);
  // A misspelled literal still falls back to the displayed whole word at rank two.
  await page.reload();
  const fallback = await simulatePhrase(page, {retries:0, noiseMs:600, seed:'7'});
  assert.equal(fallback.output,'i');
  assert.equal(fallback.simulation.words[0].outcome,'top-whole-word');
  assert.equal(fallback.simulation.enter_presses[0].selected_id,1);
 }
 if (likely) {
  for (const [query,count] of [['',3],['&words=1',1],['&words=0',3],['&words=2.5',3],['&words=19',3],['&words=6',6],['&words=18',18]]) {
   const reference = predictions[count-1];
   await page.goto(url + '&experiment=1&reference=' + reference + query);
   const report = await simulatePhrase(page);
   assert.equal(report.likely_count,count);
   assert.equal(report.summary.presses,1);
   assert.equal(report.output,reference);
   assert.deepEqual(report.actions[0].enter_clocks.map(c=>c.label),predictions.slice(0,count));
   const cards = await page.evaluate(() => {
    const {clockgrid, keygrid} = window.trialDriver.keyboard;
    const predictions = [...clockgrid.wordClocks].filter(([id])=>id<84).map(([,c])=>c);
    return {labels:predictions.map(c=>c.text),rowCount:new Set(predictions.map(c=>c.y_pos)).size,
     aboveLetters:predictions.every(c=>c.y_pos+2.1*c.radius<keygrid.y_positions[0][0])};
   });
   assert.deepEqual(cards.labels,predictions.slice(0,count));
   assert.equal(cards.aboveLetters,true);
   assert.equal(cards.rowCount,count===18 ? 3 : count<=3 ? 1 : 2);
   if (screenshot && count===18) {
    await page.evaluate(() => document.getAnimations().forEach(animation => animation.finish()));
    await page.screenshot({path:screenshot + '.max.png'});
   }
  }
 }
 if (layoutName === 'top6') {
  // The sixth prediction shares its next letter with several other candidates.
  await page.goto(url + '&experiment=1&reference=this&words=1');
  const report = await simulatePhrase(page);
  assert.equal(report.output,'this');
  assert.equal(report.summary.presses,2);
  assert.equal(report.simulation.enter_presses[0].selected_id,5);
  const [space,enter]=report.actions;
  assert.deepEqual([space.enter_clock_count,enter.enter_clock_count],[3,8]);
  assert.deepEqual(enter.enter_clocks.map(c=>c.id),[0,1,2,3,4,5,84,85]);
  assert.equal(enter.enter_clocks[5].label,'this');
  assert.equal(enter.intended_id,5);
  assert.equal(report.summary.enter_clocks.mean_display,5.5);
  assert.equal(report.summary.enter_clocks.mean_enter,8);
  assert.equal(report.summary.enter_clocks.share_eight_at_enter,1);
  const total=enter.engine_time_s-report.simulation.clock_start_s;
  assert.equal(space.clock_seconds+enter.clock_seconds,total);
  assert.equal(report.summary.enter_clocks.mean_time,(3*space.clock_seconds+8*enter.clock_seconds)/total);
 }
 assert.deepEqual(errors,[]);
 await page.close();
}

let browser;
try {
 browser=await chromium.launch({headless:true,...(process.env.QUICKCLICK_BROWSER_CHANNEL?{channel:process.env.QUICKCLICK_BROWSER_CHANNEL}:{})});
 await checkRowColumn(browser, `http://127.0.0.1:${server.address().port}`);
 await checkModuleURLs('rowcol.html');
 await checkLeftPredictions(browser, `http://127.0.0.1:${server.address().port}`, mockTextSlinger, aimAt);
 await checkSwitchCues(browser);
 await checkSpin(browser, `http://127.0.0.1:${server.address().port}`, mockTextSlinger, aimAt);
 await checkEow(browser, `http://127.0.0.1:${server.address().port}`, mockTextSlinger, aimAt);
 await checkSingleSwitch(browser, `http://127.0.0.1:${server.address().port}`, mockTextSlinger, aimAt);
 await checkHoldSwitch(browser, `http://127.0.0.1:${server.address().port}`, mockTextSlinger, aimAt);
 await checkTopLayout(browser, 'likely');
 await checkTopLayout(browser, 'top6');
 await checkTopLayout(browser, 'top5');
 await checkTopLayout(browser, 'top');
 for (const mode of ['subword', 'ngram', 'legacy']) {
  await checkKeyboard(browser, mode);
  await checkKeyboard(browser, mode, true);
 }
 await checkSimulatedRetries(browser);
 await checkWordsPerLetter(browser);
 await checkModuleURLs('oneclick.html');
}finally{
 if(browser)await browser.close();await new Promise(resolve=>server.close(resolve));
}
