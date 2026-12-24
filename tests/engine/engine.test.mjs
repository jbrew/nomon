import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {createOneClickEngine, CLOCK_IDS} from '../../js/oneclick/engine/index.mjs';
import {wordRequest} from '../../js/oneclick/textslinger-transport.mjs';
import {enterClockSnapshot} from '../../js/oneclick/experiment.mjs';
const traces=JSON.parse(fs.readFileSync(new URL('./fixtures/baseline.json',import.meta.url)));
function equivalent(actual,expected,path='') {
    if(typeof expected==='number') {
        if (path.includes('.phases[') || path.includes('.valid_word_indices[') || path.endsWith('.id') || path.endsWith('_seq')) {
            assert.equal(actual, expected, path); return;
        }
        assert.ok(typeof actual==='number' && Math.abs(actual-expected)<=1e-10,`${path}: ${actual} != ${expected}`);
    } else if(Array.isArray(expected)) {
        assert.ok(Array.isArray(actual),path);assert.equal(actual.length,expected.length,`${path}.length`);
        expected.forEach((x,i)=>equivalent(actual[i],x,`${path}[${i}]`));
    } else if(expected && typeof expected==='object') {
        const additional = path.endsWith('.snapshot') ? ['rotate_index', 'layout_revision'] :
            (path.endsWith('.letters') || path.endsWith('.words')) ? ['clocks'] : [];
        assert.deepEqual(Object.keys(actual).filter(k=>!additional.includes(k)).sort(),Object.keys(expected).sort(),path);
        for(const key of Object.keys(expected))equivalent(actual?.[key],expected[key],`${path}.${key}`);
    } else assert.equal(actual,expected,path);
}
for(const trace of traces)test(`original parity: ${trace.name}`,()=>{
 // Frozen pre-extraction traces intentionally retain uncompensated Enter selection.
 const engine=createOneClickEngine({useClickOffset: false, letterModel:'replay'});
 for(const [index,step] of trace.steps.entries()) {
  let result;for(const event of step.events)result=engine.dispatch(event);
  equivalent(result,{snapshot:step.snapshot,effects:step.effects},`${trace.name} checkpoint ${index} ${step.label}`);
 }
});

test('every QuickClick layout starts a word with 200 candidates and the same search budget', () => {
 for (const layout of [{wordsPerLetter:1}, {wordsPerLetter:2}, {wordsPerLetter:3}, {likelyCount:3}, {top5:true}, {top6:true}, {eow:true}, {spin:true}]) {
  const engine=createOneClickEngine(layout);
  const [effect]=engine.dispatch({type:'initialize',time:0}).effects;
  const request=wordRequest(effect);
  assert.deepEqual(request.word_config,{beam_best:8,max_active_hypotheses:320});
  assert.equal(request.nbest,200);
  assert.equal(request.input_channel.complete_prior,layout.spin ? 0 : 0.5);
  assert.deepEqual(request.input_events,[]);
 }
});

test('uniformWeight mixes each QuickClick letter once and preserves per-layout defaults', () => {
 for (const uniformWeight of [-0.1, 1.01, NaN, Infinity, null, '0.01']) {
  assert.throws(() => createOneClickEngine({uniformWeight}), /uniformWeight/);
 }
 for (const layout of [{wordsPerLetter:1}, {wordsPerLetter:3}, {likelyCount:3}, {top5:true}, {top6:true}, {eow:true}, {spin:true}]) {
  const press = options => {
   const engine=createOneClickEngine({...layout,...options});
   const [request]=engine.dispatch({type:'initialize',time:0}).effects;
   engine.dispatch({type:'prediction-response', time:0, data:{prefix:[]}, spin:request.spin, eowRevision:request.eowRevision});
   return engine.dispatch({type:'space',time:0.01});
  };
  const defaultWeight=layout.spin ? 0.01 : 0;
  assert.equal(press({}).snapshot.uniform_weight,defaultWeight);
  assert.deepEqual(press({}),press({uniformWeight:defaultWeight}));
  const gaussian=press({uniformWeight:0}).snapshot;
  for (const uniformWeight of [0.01,0.1,1]) {
   const {effects,snapshot:s}=press({uniformWeight});
   assert.equal(s.uniform_weight,uniformWeight);
   assert.deepEqual(s.delay_model,gaussian.delay_model);
   const payload=wordRequest(effects[0]);
   assert.equal(payload.input_channel.uniform_mixture_probability,0);
   for (const [i,g] of gaussian.observations[0].entries()) {
    const expected=Math.log((1-uniformWeight)*Math.exp(g)+uniformWeight/gaussian.letters.period);
    assert.equal(s.observations[0][i],expected);
    assert.equal(payload.input_events[0].alternatives[i].log_likelihood,expected);
   }
  }
 }
});

function offsetEngine(config = {}) {
 const engine = createOneClickEngine({rotateIndex: 20, ...config});
 engine.dispatch({type: 'initialize', time: 0});
 loadOffsetWord(engine);
 return engine;
}
function loadOffsetWord(engine) {
 engine.dispatch({type: 'prediction-response', time: engine.getSnapshot().words?.latest_time ?? 0,
  data: {prefix: [{text: 'hello', logprob: 0}], best: []}});
}
function pressWithOffset(engine, id, offset) {
 const group = engine.getSnapshot().words, step = group.period / group.num_divs_time;
 let elapsed = group.period / 2 - group.phases[id] * step + offset;
 while (elapsed < 0) elapsed += group.period;
 const time = group.latest_time + elapsed;
 for (let frame = 1; frame * step <= elapsed + 1e-12; frame++) {
  engine.dispatch({type: 'frame', group: 'words', time: group.latest_time + frame * step});
 }
 return engine.dispatch({type: 'enter', time}).snapshot;
}
function trainOffset(engine, count, offset) {
 for (let i = 0; i < count; i++) {
  const id = engine.getSnapshot().valid_word_indices[0];
  const result = pressWithOffset(engine, id, offset);
  assert.equal(result.last_selection.id, id);
  assert.ok(Math.abs(result.last_selection.location - offset) < 1e-10);
  loadOffsetWord(engine);
 }
}
test('Enter uses the learned offset by default after three commits, with an explicit opt-out', () => {
 for (const count of [0, 1, 2, 3]) {
  const enabled = offsetEngine(), disabled = offsetEngine({useClickOffset: false});
  trainOffset(enabled, count, .1); trainOffset(disabled, count, .1);
  assert.deepEqual(enabled.getSnapshot(), disabled.getSnapshot());
  const before = enabled.getSnapshot(), word = before.valid_word_indices[0];
  // Only the word is available before the first commit. Once Undo competes,
  // the learned positive delay favors the late word after bootstrap.
  const compensated = pressWithOffset(enabled, word, .23);
  const uncompensated = pressWithOffset(disabled, word, .23);
  assert.equal(uncompensated.last_selection.id, count ? CLOCK_IDS.undo : word);
  assert.equal(compensated.last_selection.id, count && count < 3 ? CLOCK_IDS.undo : word);
  if (count === 3) {
   assert.equal(compensated.typed, 'hello '.repeat(4));
   assert.ok(Math.abs(compensated.delay_model.mu - (.9 * before.delay_model.mu + .1 * .23)) < 1e-10);
   assert.ok(Math.abs(compensated.last_selection.location - .23) < 1e-10);
  }
 }
});
test('learned offset also applies to Undo; rollback restores learning and bootstrap gating', () => {
 const enabled = offsetEngine(), disabled = offsetEngine({useClickOffset: false});
 trainOffset(enabled, 3, .1); trainOffset(disabled, 3, .1);
 const before = enabled.getSnapshot();
 // With Undo at a late .21 seconds, its competing word is at -.19 seconds.
 const result = pressWithOffset(enabled, CLOCK_IDS.undo, .21);
 assert.equal(result.last_selection.id, CLOCK_IDS.undo);
 assert.equal(pressWithOffset(disabled, CLOCK_IDS.undo, .21).last_selection.id, before.valid_word_indices[0]);
 assert.equal(result.typed, 'hello '.repeat(2));
 assert.equal(result.delay_model.n_samples, 2);
 assert.equal(result.delay_model.mu, before.delay_model.last_update.mu);
 loadOffsetWord(enabled);
 assert.equal(pressWithOffset(enabled, before.valid_word_indices[0], .23).last_selection.id, CLOCK_IDS.undo);
});
test('successive word Undos restore the exact calibration, including across a new branch', () => {
 for (const options of [{wordsPerLetter:1}, {top5:true}, {spin:true}]) {
  const engine=createOneClickEngine({...options,initialDelay:{mu:.03,sigma2:.0025,n_samples:2}});
  const send = event => engine.dispatch({time:0,...event});
  function reply({effects}) {
   for (const {spin,wordRevision} of effects) send({type:'prediction-response',spin,wordRevision,
    data:{prefix:[{text:'hello',logprob:0}],best:[]}});
   return engine.getSnapshot().delay_model;
  }
  const start=reply(send({type:'initialize'}));
  function press(id,offset) {
   const {words:g}=engine.getSnapshot();
   assert(g.clocks[id].active);
   const time=g.latest_time+g.period*(.5-g.phases[id]/g.num_divs_time)+offset;
   return reply(send({type:'enter',time}));
  }
  const word=engine.getSnapshot().valid_word_indices[0];
  const first=press(word,.03);
  const second=press(word,.22);
  press(word,-.17);
  assert.deepEqual(press(CLOCK_IDS.undo,.04),second);
  assert.deepEqual(press(CLOCK_IDS.undo,.04),first);
  const restore=engine.getSnapshot().restore_id;
  assert.notDeepEqual(press(restore,-.12),second);
  assert.deepEqual(press(CLOCK_IDS.undo,.04),first);
  assert.deepEqual(press(CLOCK_IDS.undo,.04),start);
  assert.equal(start.n_samples,2);
  assert.equal(start.last_update,null);
  assert.equal(engine.getSnapshot().typed,'');
 }
});

test('initial calibration is detached, validates inputs and cannot import an old word history', () => {
 const calibration={mu:.08,sigma2:.025,n_samples:5,last_update:{mu:0}};
 const engine=createOneClickEngine({initialDelay:calibration});
 calibration.mu=0;
 engine.dispatch({type:'initialize',time:0});
 loadOffsetWord(engine);
 assert.equal(engine.getSnapshot().delay_model.mu,.08);
 assert.equal(engine.getSnapshot().delay_model.last_update,null);
 for(const initialDelay of [{mu:NaN},{sigma2:0},{n_samples:-1},{n_samples:1.5}]) {
  assert.throws(()=>createOneClickEngine({initialDelay}),/calibration/);
 }
});

test('negative learned offsets compensate early Enter clicks', () => {
 const enabled = offsetEngine(), disabled = offsetEngine({useClickOffset: false});
 trainOffset(enabled, 8, -.15); trainOffset(disabled, 8, -.15);
 assert.ok(enabled.getSnapshot().delay_model.mu < 0);
 const word = enabled.getSnapshot().valid_word_indices[0];
 assert.equal(pressWithOffset(enabled, word, -.22).last_selection.id, word);
 assert.equal(pressWithOffset(disabled, word, -.22).last_selection.id, CLOCK_IDS.undo);
});

test('reference source hashes match the pre-extraction manifest',()=>{
 const manifest=JSON.parse(fs.readFileSync(new URL('./fixtures/source-manifest.json',import.meta.url)));
 for(const name of fs.readdirSync(new URL('./reference/',import.meta.url)).filter(x=>x.endsWith('.js'))) {
  const hash=crypto.createHash('sha256').update(fs.readFileSync(new URL(`./reference/${name}`,import.meta.url))).digest('hex');
  assert.equal(hash,manifest.sha256[`js/oneclick/${name}`],name);
 }
});
function readyEngine() {
 const engine=createOneClickEngine();
 engine.dispatch({type:'initialize',time:0});
 loadOffsetWord(engine);
 assert.ok(engine.getSnapshot().ready);return engine;
}
test('snapshots, response inputs and effects cannot mutate engine state',()=>{
 const engine=readyEngine();
 const data={prefix:[{text:'hello',logprob:-0.1}],best:[]};
 engine.dispatch({type:'prediction-response',time:2,data});data.prefix[0].text='external mutation';
 const saved=engine.getSnapshot();
 const result=engine.dispatch({type:'space',time:2.01});
 const after=engine.getSnapshot();
 result.snapshot.letters.phases.fill(-1);result.snapshot.typed_versions.push('external');
 result.snapshot.observations[0][0]=123;result.snapshot.words_by_letter.h[0].text='external';
 result.effects[0].distribs[0].distrib[0].logProb=123;
 assert.deepEqual(engine.getSnapshot(),after);
 assert.equal(saved.words_by_letter.h[0].text,'hello');
 assert.deepEqual(JSON.parse(JSON.stringify(after)),after);
});
test('sessions are independent and ticks advance exactly once, even after a stall',()=>{
 const a=readyEngine(),b=readyEngine(),before=b.getSnapshot();
 const result=a.dispatch({type:'frame',group:'letters',time:1000}).snapshot;
 assert.deepEqual(result.letters.phases,before.letters.phases.map(x=>(x+1)%before.letters.num_divs_time));
 assert.deepEqual(result.words,before.words);
 assert.deepEqual(b.getSnapshot(),before);
 a.dispatch({type:'speed-change',index:20});assert.equal(a.getSnapshot().words.period,before.words.period);
 assert.equal(a.getSnapshot().letters.period,0.84);
});
test('batched frame events preserve phases and time',()=>{
 const single=offsetEngine({likelyCount:6}),batch=offsetEngine({likelyCount:6});
 for(const group of ['letters','words']){
  for(let i=1;i<=93;i++)single.dispatch({type:'frame',group,time:i*0.04});
  batch.dispatch({type:'frame',group,time:93*0.04,ticks:93});
  assert.deepEqual(batch.getSnapshot(),single.getSnapshot());
  assert.throws(()=>batch.dispatch({type:'frame',group,time:4,ticks:-1}),RangeError);
 }
});
test('word speed is independent and live changes preserve selections, spacing and letter timing',()=>{
 const engine=offsetEngine({rotateIndex:5,wordRotateIndex:10,likelyCount:18,commands:[{label:'Settings',idle:true}]});
 const start=engine.getSnapshot();
 assert.equal(start.letters.period,3.64);
 assert.equal(start.words.period,2.24);
 engine.dispatch({type:'space',time:0.05});
 const prefix=Array.from({length:18},(_,i)=>({text:'word'+i,logprob:-i}));
 engine.dispatch({type:'prediction-response',time:0.1,data:{prefix,best:[]}});
 engine.dispatch({type:'idle'});
 const before=engine.dispatch({type:'frame',group:'words',time:0.5,ticks:13}).snapshot;
 const {snapshot:after,effects}=engine.dispatch({type:'speed-change',group:'words',index:20});
 assert.deepEqual(effects,[]);
 assert.deepEqual(before.letters,after.letters);
 assert.deepEqual(before.observations,after.observations);
 assert.deepEqual(before.valid_word_indices,after.valid_word_indices);
 assert.equal(after.words.latest_time,before.words.latest_time);
 assert.equal(after.words.period,0.84);
 assert.equal(after.valid_word_indices.length,21);
 assert.equal(new Set(after.valid_word_indices.map(id=>after.words.phases[id])).size,21);
 assert.equal(after.words.phases[0],Math.round(13*21/56));
 assert.deepEqual(engine.dispatch({type:'speed-change',group:'letters',index:12}).snapshot.words,after.words);
 assert.equal(pressWithOffset(engine,5,0).typed,'word5 ');
 assert.throws(()=>createOneClickEngine({wordRotateIndex:21}),/wordRotateIndex/);
 assert.throws(()=>engine.dispatch({type:'speed-change',group:'invalid',index:1}),/group/);
});
test('labels and rendered angles describe the selectable logical clocks',()=>{
 const s=readyEngine().getSnapshot();
 assert.deepEqual(s.words.clocks.filter(c=>c.active).map(c=>c.id),s.valid_word_indices);
 for(const group of [s.letters,s.words])for(const clock of group.clocks){
  assert.equal(clock.phase,group.phases[clock.id]);
  assert.equal(clock.angle,-Math.PI+(-Math.PI/2+2*Math.PI*clock.phase/group.num_divs_time));
 }
 assert.equal(s.words.clocks[85].label,'Undo');
});
test('import has no browser, timer, network or wall-clock dependency',()=>{
 const url=new URL('../../js/oneclick/engine/index.mjs',import.meta.url).href;
 const script=`const fail=()=>{throw Error('host dependency')};
 globalThis.setInterval=globalThis.setTimeout=globalThis.fetch=fail; Date.now=fail;
 const {createOneClickEngine}=await import(${JSON.stringify(url)});
 const e=createOneClickEngine();e.dispatch({type:'initialize',time:0});
 if(e.getSnapshot().ready)throw Error('Unexpected ready');`;
 const result=spawnSync(process.execPath,['--input-type=module','-e',script],{encoding:'utf8',timeout:5000});
 assert.equal(result.status,0,result.stderr);
});
test('startup gating, early input, and invalid event contracts',()=>{
 const engine=createOneClickEngine();
 assert.throws(()=>engine.dispatch({type:'space',time:0}),/initialize/);
 assert.equal(engine.dispatch({type:'initialize',time:0}).effects.length,1);
 assert.throws(()=>engine.dispatch({type:'initialize',time:1}),/already/);
 assert.equal(engine.dispatch({type:'space',time:0}).effects.length,0);
 assert.throws(()=>engine.dispatch({type:'frame',group:'letters'}),/finite time/);
 assert.throws(()=>engine.dispatch({type:'frame',group:'wrong',time:1}),/group/);
 assert.throws(()=>engine.dispatch({type:'speed-change',index:99}),/speed/);
 assert.throws(()=>engine.dispatch({type:'unknown'}),/Unknown/);
});
test('wordsPerLetter caps the completions in one key and keeps the clock IDs',()=>{
 const prefix=['the','they','that','and','you'].map((text,i)=>({text,logprob:-1-i}));
 const placed=config=>{const engine=offsetEngine(config);
  engine.dispatch({type:'prediction-response',time:engine.getSnapshot().words.latest_time,data:{prefix,best:[]}});
  const s=engine.getSnapshot();return {s,texts:Object.fromEntries(Object.entries(s.words_by_letter).map(([k,v])=>[k,v.map(w=>w.text)]))};};
 const three=placed({}),one=placed({wordsPerLetter:1});
 assert.deepEqual(three.texts,{t:['the','they','that']});
 assert.deepEqual(one.texts,{t:['the'],a:['and'],y:['you']});
 assert.deepEqual(one.s.valid_word_indices,[0,57,72]);
 assert.equal(one.s.words.clocks[CLOCK_IDS.undo].label,'Undo');
 for(const wordsPerLetter of [0,4,1.5])assert.throws(()=>createOneClickEngine({wordsPerLetter}),/wordsPerLetter/);
});
test('only the current spelling can enable Enter, including after a commit or Undo', () => {
 for (const config of [{wordsPerLetter:1},{wordsPerLetter:3},{top5:true},{top6:true},{likelyCount:3}]) {
  const engine=createOneClickEngine({...config,commands:[{idle:true,label:'Settings'}]});
  const send=type=>engine.dispatch({type,time:engine.getSnapshot().words?.latest_time ?? 0});
  const reply=({wordRevision},text)=>engine.dispatch({type:'prediction-response',wordRevision,
   time:engine.getSnapshot().words?.latest_time ?? 0,data:{prefix:[{text,logprob:-1}]}}).snapshot;
  const blocked=()=>{
   const before=engine.getSnapshot();
   assert.equal(before.word_response_complete,false);
   assert.deepEqual(enterClockSnapshot(before,0).enter_clocks,[]);
   assert.deepEqual(send('enter'),{snapshot:before,effects:[]});
  };
  const first=send('initialize').effects[0];
  reply(first,'coffee');
  const a=send('space').effects[0];
  blocked();
  const b=send('space').effects[0];
  assert.ok(b.wordRevision > a.wordRevision);
  reply(a,'stale');
  send('word-clock-reflow');
  send('idle');
  blocked();
  const fresh=reply(b,'Coffee');
  assert.equal(fresh.undo_hint.label,'Undo spelling');
  assert.deepEqual(reply(a,'stale'),fresh);
  assert.deepEqual(reply(b,'duplicate'),fresh);
  pressWithOffset(engine,fresh.valid_word_indices[0],0);
  blocked();
  loadOffsetWord(engine);
  assert.equal(engine.getSnapshot().undo_hint.label,'Undo “Coffee”');
  pressWithOffset(engine,CLOCK_IDS.undo,0);
  blocked();
  reply(b,'stale');
  blocked();
  loadOffsetWord(engine);
  assert.equal(engine.getSnapshot().undo_hint,null);
  assert.ok(engine.getSnapshot().restore_id !== undefined);
 }
});
test('Undo uses a clock only while a spelling or committed word can be removed', () => {
 for (const layout of [{wordsPerLetter:1},{wordsPerLetter:3},{top5:true},{top6:true},{likelyCount:3}]) {
  const engine=offsetEngine({...layout,commands:[{idle:true,label:'Settings',preserveInput:true}]});
  const reply=()=>engine.dispatch({type:'prediction-response',time:engine.getSnapshot().words.latest_time,
   data:{prefix:['cat','sat','on'].map((text,i)=>({text,logprob:-i}))}}).snapshot;
  const check=(s,available)=>{
   assert.equal(s.words.clocks[CLOCK_IDS.undo].active,available);
   assert.equal(Boolean(s.undo_hint),available);
   assert.equal(enterClockSnapshot(s,0).enter_clocks.some(c=>c.kind==='undo'),available);
   const ids=s.valid_word_indices;
   assert.deepEqual(ids.map(id=>s.words.phases[id]),ids.map((_,i)=>Math.floor(i*s.words.num_divs_time/ids.length)));
  };
  const initial=reply();
  check(initial,false);
  assert.equal(initial.valid_word_indices.length,3);
  const idle=engine.dispatch({type:'idle'}).snapshot;
  assert.equal(idle.valid_word_indices.at(-1),CLOCK_IDS.command);
  check(idle,false);
  engine.dispatch({type:'space',time:0});
  check(reply(),true);
  const clear=pressWithOffset(engine,CLOCK_IDS.undo,0);
  check(clear,false);
  assert.deepEqual(clear.valid_word_indices,[]);
  assert.deepEqual(engine.dispatch({type:'enter',time:clear.words.latest_time}).effects,[]);
  check(reply(),false);
  pressWithOffset(engine,initial.valid_word_indices[0],0);
  check(reply(),true);
  engine.dispatch({type:'space',time:engine.getSnapshot().words.latest_time});
  check(reply(),true);
  pressWithOffset(engine,CLOCK_IDS.undo,0);
  check(reply(),true);
  check(pressWithOffset(engine,CLOCK_IDS.undo,0),false);
  const removed=reply();
  check(removed,false);
  assert.equal(removed.restore_id,initial.valid_word_indices[0]);
  pressWithOffset(engine,removed.restore_id,0);
  check(reply(),true);
 }
});
test('top5 ranks across both pools before applying a single limit and keeps the literal separate', () => {
 const engine = offsetEngine({top5:true, wordsPerLetter:1});
 const reply = data => engine.dispatch({type:'prediction-response', time:0, data}).snapshot;
 const labels = s => s.valid_word_indices.map(id => s.words.clocks[id].label);
 const options = texts => texts.map((text,i) => ({text, logprob:-i}));
 const start = reply({prefix:options(['this','the','to','try','time','today'])});
 assert.deepEqual(labels(start), ['this','the','to','try','time']);
 assert.equal(start.literal_word, null);
 for (let i=0; i<2; i++) engine.dispatch({type:'space',time:0});
 const mixed = reply({
  prefix:[{text:'we',logprob:0},{text:'hot',logprob:-4},{text:'HeLLo',logprob:-9},
          {text:'hello',logprob:-1},{text:'hill',logprob:-2,rank:2},{text:'hold',logprob:-3}],
  best:[{text:'a',logprob:0},{text:'he',logprob:-2,rank:1},{text:'hi',logprob:-5}]
 });
 const literal = mixed.literal_word.text;
 assert.deepEqual(labels(mixed), ['hello','he','hill','hold','hot',literal,'Undo']);
 assert.equal(mixed.top_word,'hello');
 assert.deepEqual(mixed.best_words.map(w => w.clock_id), [1]);
 assert.deepEqual(labels(engine.dispatch({type:'word-clock-reflow'}).snapshot), labels(mixed));
 const allBest = reply({best:options(['in','to','as','on','at','it'])});
 assert.deepEqual(labels(allBest), ['in','to','as','on','at',literal,'Undo']);
 assert.equal(allBest.best_words.length,5);
 assert.equal(pressWithOffset(engine,4,0).typed,'at ');
});
test('top5 keeps the literal clock even for a matching or missing prediction', () => {
 const engine = offsetEngine({top5:true});
 engine.dispatch({type:'space',time:0});
 const reply = best => engine.dispatch({type:'prediction-response', time:0, data:{best}}).snapshot;
 const empty = reply([]);
 assert.deepEqual(empty.valid_word_indices,[CLOCK_IDS.literal,CLOCK_IDS.undo]);
 const text = empty.literal_word.text;
 const one = reply([{text,logprob:-1}]);
 assert.deepEqual(one.valid_word_indices,[0,CLOCK_IDS.literal,CLOCK_IDS.undo]);
 assert.equal(pressWithOffset(engine,CLOCK_IDS.literal,0).typed,text+' ');
});
test('top6 offers three next words, then six ranked choices until commit or Undo', () => {
 const engine = offsetEngine({top6:true, wordsPerLetter:1});
 const options = texts => texts.map((text,i) => ({text, logprob:-i}));
 const reply = data => engine.dispatch({type:'prediction-response', time:engine.getSnapshot().words.latest_time, data}).snapshot;
 const labels = state => state.valid_word_indices.map(id => state.words.clocks[id].label);
 const start = () => {
  const s = reply({prefix:options(['the','they','there','i','and'])});
  assert.deepEqual(labels(s), ['the','they','there',...(s.typed ? ['Undo'] : [])]);
  assert.equal(s.literal_word,null);
 };
 start();
 engine.dispatch({type:'space',time:0});
 const completions = ['the','they','there','then','this','thanks','more'];
 const s = reply({prefix:options(completions)});
 assert.deepEqual(labels(s), [...completions.slice(0,6),s.literal_word.text,'Undo']);
 assert.deepEqual(labels(engine.dispatch({type:'word-clock-reflow'}).snapshot),labels(s));
 assert.equal(pressWithOffset(engine,CLOCK_IDS.undo,0).observations.length,0);
 start();
 for (let i=0; i<2; i++) engine.dispatch({type:'space',time:engine.getSnapshot().words.latest_time});
 const whole = ['in','to','as','on','at','it','of'];
 const full = reply({best:options(whole)});
 assert.deepEqual(labels(full), [...whole.slice(0,6),full.literal_word.text,'Undo']);
 assert.deepEqual(full.best_words.map(w => w.clock_id), [0,1,2,3,4,5]);
 assert.equal(pressWithOffset(engine,5,0).typed,'it ');
 start();
 assert.throws(()=>createOneClickEngine({top5:true,top6:true}),/top5 and top6/);
});
test('likely keeps the same ranked count at sentence start, mid-word, after commit and after Undo', () => {
 const options = ['there','they','then','these','thus','that','those','the','their'].map((text,i) => ({text,logprob:-i}));
 for (const likelyCount of [1,4,6,8]) {
  const engine = offsetEngine({likelyCount, wordsPerLetter:1});
  const reply = data => engine.dispatch({type:'prediction-response',time:engine.getSnapshot().words.latest_time,data}).snapshot;
  const labels = s => s.valid_word_indices.map(id => s.words.clocks[id].label);
  const start = () => {
   const s = reply({prefix:options});
   assert.deepEqual(labels(s),[...options.slice(0,likelyCount).map(w=>w.text),...(s.typed ? ['Undo'] : [])]);
   assert.equal(s.literal_word,null);
  };
  start();
  engine.dispatch({type:'space',time:0});
  const mid = reply({prefix:[...options,{text:'THERE',logprob:-1.5}],best:[{text:'i',logprob:-0.5}]});
  const expected = ['there','i','they','then','these','thus','that','those'].slice(0,likelyCount);
  assert.deepEqual(labels(mid),[...expected,mid.literal_word.text,'Undo']);
  assert.deepEqual(labels(engine.dispatch({type:'word-clock-reflow'}).snapshot),labels(mid));
  assert.equal(pressWithOffset(engine,likelyCount-1,0).typed,expected.at(-1)+' ');
  start();
  assert.equal(pressWithOffset(engine,CLOCK_IDS.undo,0).typed,'');
  start();
  const sparse = reply({prefix:options.slice(0,1)});
  assert.deepEqual(labels(sparse),likelyCount === 1 ? ['there'] : ['there',expected.at(-1)]);
  assert.equal(sparse.words.clocks[sparse.restore_id].label,expected.at(-1));
 }
});

// Commit an arbitrary word, remove it and reply with the new word-start predictions.
function deletedWord(config, predictions, text='Coffee') {
 const engine=offsetEngine({...config,rotateIndex:2});
 const reply=words=>engine.dispatch({type:'prediction-response',time:engine.getSnapshot().words.latest_time,
  data:{prefix:words.map((text,i)=>({text,logprob:-i}))}}).snapshot;
 const choose=id=>pressWithOffset(engine,id,0);
 const initial=reply([text]);
 assert.equal(choose(initial.valid_word_indices[0]).typed,text+' ');
 reply(['and','then']);
 assert.equal(choose(CLOCK_IDS.undo).typed,'');
 const s=reply(predictions);
 const choices=s.valid_word_indices.filter(id=>id<CLOCK_IDS.literal).map(id=>s.words.clocks[id].label);
 assert.equal(s.words.clocks[s.restore_id].label,text);
 assert.equal(s.delay_model.n_samples,0);
 assert.equal(s.top_word,predictions[0]??'');
 assert.deepEqual(enterClockSnapshot(s,0).enter_clocks.filter(c=>c.kind==='restore').map(c=>c.id),[s.restore_id]);
 return {engine,s,choices,choose,reply};
}

test('Original and Top keep Restore in the first-letter box under both prediction limits',()=>{
 for (const [wordsPerLetter,predictions,expected,slot] of [
  [1,['can','the','is'],['Coffee','is','the'],0],
  [1,['the','is','good'],['Coffee','is','the'],0],
  [2,['cat','call','the'],['cat','Coffee','the'],1],
  [2,['cat','COFFEE','is'],['cat','Coffee','is'],1],
  [3,['cat','can','cup'],['cat','can','Coffee'],2],
  [2,['cat'],['cat','Coffee'],1]
 ]) {
  const {engine,s,choices,choose,reply}=deletedWord({wordsPerLetter},predictions);
  assert.deepEqual(choices,expected);
  assert.equal(s.restore_id,2*3+slot);
  assert.equal(s.words_by_letter.c[slot].text,'Coffee');
  assert.equal(engine.dispatch({type:'word-clock-reflow'}).snapshot.restore_id,s.restore_id);
  const restored=choose(s.restore_id);
  assert.equal(restored.typed,'Coffee ');
  assert.equal(restored.delay_model.n_samples,1);
  assert.equal(restored.restore_id,undefined);
  assert.equal(reply(['then']).restore_id,undefined);
 }
});

test('ranked Restore uses the last word-start slot, keeps existing matches, and clears on spelling',()=>{
 for (const [config,limit] of [[{top5:true},5],[{top6:true},3],[{likelyCount:1},1],[{likelyCount:4},4]]) {
  const list=['this','is','the','same','as','before'];
  const {engine,s,choices,choose,reply}=deletedWord(config,list);
  assert.deepEqual(choices,[...list.slice(0,limit-1),'Coffee']);
  assert.equal(s.restore_id,limit-1);
  const {snapshot:pending}=engine.dispatch({type:'space',time:s.letters.latest_time});
  assert.equal(pending.restore_id,undefined);
  assert.equal(reply(list).restore_id,undefined);
  choose(CLOCK_IDS.undo);
  assert.equal(reply(list).restore_id,undefined);
  const match=deletedWord(config,['COFFEE',...list]);
  assert.equal(match.s.restore_id,0);
  assert.deepEqual(match.choices,['Coffee',...list.slice(0,limit-1)]);
  assert.equal(match.choose(0).typed,'Coffee ');
 }
});

test('another deletion replaces Restore, while a different selection cancels it',()=>{
 const {s,choose,reply}=deletedWord({likelyCount:3},['tea','water','juice']);
 assert.equal(choose(s.restore_id).typed,'Coffee ');
 reply(['milk']);
 choose(0);
 reply(['cream']);
 choose(CLOCK_IDS.undo);
 const first=reply(['tea']);
 assert.equal(first.words.clocks[first.restore_id].label,'milk');
 choose(CLOCK_IDS.undo);
 const second=reply(['tea']);
 assert.equal(second.words.clocks[second.restore_id].label,'Coffee');
 assert.equal(choose(0).typed,'tea ');
 assert.equal(reply(['coffee']).restore_id,undefined);
});
test('likely leaves distinct phases for all controls at the fastest speed and rejects unsafe counts', () => {
 const engine = offsetEngine({likelyCount:18, commands:[{idle:true,label:'Settings'}]});
 const {effects} = engine.dispatch({type:'space',time:0});
 assert.ok(effects[0].numBest >= 18);
 const best = [...'abcdefghijklmnopqrst'].map((text,i) => ({text,logprob:-i}));
 engine.dispatch({type:'prediction-response',time:0,data:{best}});
 const s = engine.dispatch({type:'idle'}).snapshot;
 assert.deepEqual(s.valid_word_indices,[...Array(18).keys(),CLOCK_IDS.literal,CLOCK_IDS.undo,CLOCK_IDS.command]);
 assert.equal(new Set(s.valid_word_indices.map(id=>s.words.phases[id])).size,21);
 assert.equal(pressWithOffset(engine,17,0).typed,'r ');
 for (const likelyCount of [0,-1,19,1.5,'5',NaN]) {
  assert.throws(()=>createOneClickEngine({likelyCount}),/likelyCount/);
 }
 for (const flag of ['top5','top6']) assert.throws(()=>createOneClickEngine({[flag]:true,likelyCount:4}),/likelyCount/);
});
test('a command word offers its clock, and choosing it types nothing',()=>{
 const engine=offsetEngine({commands:[{word:'set',label:'Settings'}]});
 for(let i=0;i<3;i++)engine.dispatch({type:'space',time:engine.getSnapshot().letters.latest_time+0.01*(i+1)});
 const latest=()=>engine.getSnapshot().words.latest_time;
 engine.dispatch({type:'prediction-response',time:latest(),data:{prefix:[],best:[{text:'sea',logprob:0}]}});
 let s=engine.getSnapshot();
 assert.equal(s.words.clocks.length,CLOCK_IDS.command+1);
 if(s.literal_word.text!=='set')assert.ok(!s.valid_word_indices.includes(CLOCK_IDS.command));
 engine.dispatch({type:'prediction-response',time:latest(),data:{prefix:[],best:[{text:'Set',logprob:0},{text:'sea',logprob:-1}]}});
 s=engine.getSnapshot();
 assert.ok(s.valid_word_indices.includes(CLOCK_IDS.command));
 assert.equal(s.words.clocks[CLOCK_IDS.command].label,'Settings');
 const after=pressWithOffset(engine,CLOCK_IDS.command,0);
 assert.equal(after.last_selection.id,CLOCK_IDS.command);
 assert.equal(after.last_selection.command,'set');
 assert.equal(after.typed,'');assert.equal(after.observations.length,0);
 engine.dispatch({type:'prediction-response',time:latest(),data:{prefix:[],best:[{text:'set',logprob:0}]}});
 assert.ok(!engine.getSnapshot().valid_word_indices.includes(CLOCK_IDS.command));
 assert.equal(createOneClickEngine().dispatch({type:'initialize',time:0}).snapshot.words,null);
 assert.throws(()=>createOneClickEngine({commands:[{word:'set'}]}),/commands/);
});
test('an idle command is offered after a rest, until the next press',()=>{
 const engine=offsetEngine({commands:[{idle:true,label:'Settings',name:'settings'}]});
 const latest=()=>engine.getSnapshot().words.latest_time;
 assert.ok(!engine.getSnapshot().valid_word_indices.includes(CLOCK_IDS.command));
 let s=engine.dispatch({type:'idle'}).snapshot;
 assert.ok(s.valid_word_indices.includes(CLOCK_IDS.command));
 assert.equal(s.words.clocks[CLOCK_IDS.command].label,'Settings');
 const after=pressWithOffset(engine,CLOCK_IDS.command,0);
 assert.equal(after.last_selection.command,'settings');
 assert.equal(after.typed,'');
 engine.dispatch({type:'prediction-response',time:latest(),data:{prefix:[{text:'hello',logprob:0}],best:[]}});
 assert.ok(!engine.getSnapshot().valid_word_indices.includes(CLOCK_IDS.command));
 engine.dispatch({type:'idle'});
 assert.ok(engine.getSnapshot().valid_word_indices.includes(CLOCK_IDS.command));
 const pending=engine.dispatch({type:'space',time:engine.getSnapshot().letters.latest_time+0.01}).snapshot;
 assert.ok(!pending.valid_word_indices.includes(CLOCK_IDS.command));
 engine.dispatch({type:'prediction-response',time:latest(),data:{prefix:[{text:'hello',logprob:0}],best:[]}});
 assert.ok(!engine.getSnapshot().valid_word_indices.includes(CLOCK_IDS.command));
 assert.throws(()=>createOneClickEngine({commands:[{label:'Settings'}]}),/commands/);
});
test('an idle Settings clock can preserve a partial word and restore the original clock spacing',()=>{
 const engine=offsetEngine({commands:[{idle:true,preserveInput:true,label:'Settings',name:'settings'}]});
 engine.dispatch({type:'space',time:0});
 loadOffsetWord(engine);
 const before=engine.getSnapshot();
 const idle=engine.dispatch({type:'idle'}).snapshot;
 assert.deepEqual(idle.valid_word_indices,[...before.valid_word_indices,CLOCK_IDS.command]);
 const after=pressWithOffset(engine,CLOCK_IDS.command,0);
 assert.equal(after.last_selection.command,'settings');
 assert.deepEqual(after.observations,before.observations);
 assert.deepEqual(after.words_by_letter,before.words_by_letter);
 assert.deepEqual(after.literal_word,before.literal_word);
 assert.equal(after.word_response_complete,true);
 assert.deepEqual(after.valid_word_indices,before.valid_word_indices);
 for(const id of before.valid_word_indices)assert.equal(after.words.phases[id],before.words.phases[id]);
});
