import assert from 'node:assert/strict';
import test from 'node:test';
import {CLOCK_IDS, createOneClickEngine} from '../../js/oneclick/engine/index.mjs';
import {Spin} from '../../js/oneclick/engine/spin.mjs';
import {localLetterScores} from '../../js/oneclick/engine/letter-model.mjs';
import {SpacedArray} from '../../js/oneclick/engine/math.mjs';
import {enterClockSnapshot} from '../../js/oneclick/experiment.mjs';
import {wordRequest, wordResponse} from '../../js/oneclick/textslinger-transport.mjs';

const list = (...words) => words.map((text, i) => ({text, logprob: 0 - i}));
const start = {prefix: list('i','the','a','you','then')};

function session(options = {}) {
    const engine = createOneClickEngine({spin:true, ...options});
    const state = engine.getSnapshot;
    const send = (type, props = {}) => engine.dispatch({type, time:0, ...props});
    const reply = ({spin}, data = start) => send('prediction-response', {spin, data});
    const {effects} = send('initialize');
    assert.equal(effects.length, 1);
    reply(effects[0]);
    const labels = () => state().valid_word_indices.map(id => state().words.clocks[id].label);
    const enter = id => {
        const g = state().words;
        assert.ok(g.clocks[id].active);
        return send('enter', {time:g.latest_time + g.period * (0.5 - g.phases[id] / g.num_divs_time)});
    };
    return {send, reply, state, labels, enter};
}

test('Spin defaults to independent speeds, four completions, one complete word and a reduced search', () => {
    const {send, reply, state, labels} = session();
    assert.equal(state().letter_model,'hybrid');
    assert.deepEqual(state().spin, {revision:1, completions:4, complete:1, search:'top2-half', uniform_weight:0.01});
    assert.equal(state().letters.period,4.92);
    assert.equal(state().words.period,4.48);
    assert.deepEqual(labels(), ['i','the','a','you']);
    const [first] = send('space').effects;
    reply(first, {prefix:list('the','and','you','with','then'), best:list('a','i')});
    assert.deepEqual(labels(), ['the','and','you','with','a','Undo']);
    const jobs = new Spin().begin(Array.from({length:12}, () => [0]));
    assert.deepEqual(jobs.map(job => job.spin.length), [0,4,6,10,11]);
    assert.equal(session({rotateIndex:7}).state().words.period,4.48);
});

test('Spin mixes 1% uniform density into each letter before folding, using the period of that press', () => {
    const {send, state} = session();
    const expected = [];
    for (const speed of [2, 7]) {
        if (speed !== 2) send('speed-change', {index:speed});
        const {letters:g, delay_model:{mu,sigma2}} = state();
        const time = g.latest_time + 0.012;
        expected.push(g.phases.map(p => {
            const offset = (p/g.num_divs_time - 0.5)*g.period + 0.012;
            const gaussian = Math.exp(-((offset-mu)**2)/(2*sigma2))/Math.sqrt(2*Math.PI*sigma2);
            return Math.log(0.99*gaussian + 0.01/g.period);
        }));
        const {snapshot, effects} = send('space', {time});
        const request = wordRequest(effects[0]);
        assert.equal(request.input_channel.uniform_mixture_probability,0);
        for (const [j,row] of expected.entries()) {
            for (const [i,score] of row.entries()) {
                assert.ok(Math.abs(snapshot.observations[j][i]-score)<1e-12);
                assert.equal(request.input_events[j].alternatives[i].log_likelihood,snapshot.observations[j][i]);
            }
        }
        if (expected.length === 2) {
            const repeat = wordRequest(effects.find(e => e.spin.length === 1));
            assert.equal(repeat.input_channel.uniform_mixture_probability,0);
            for (const [i,a] of repeat.input_events[0].alternatives.entries()) {
                assert.ok(Math.abs(a.log_likelihood-(expected[0][i]+expected[1][i]))<1e-12);
            }
        }
    }
});

test('the old spinUniformWeight alias only applies to Spin and leaves Enter unchanged', () => {
    for (const spinUniformWeight of [-0.1,1.01,NaN,Infinity]) {
        assert.throws(() => session({spinUniformWeight}), /spinUniformWeight/);
    }
    const gaussian = session({spinUniformWeight:0});
    assert.equal(gaussian.state().uniform_weight,0);
    assert.equal(session({uniformWeight:0,spinUniformWeight:0.3}).state().spin.uniform_weight,0);
    const regular = session();
    assert.deepEqual(gaussian.enter(1).snapshot.delay_model, regular.enter(1).snapshot.delay_model);
    const scores = session({spinUniformWeight:0}).send('space').snapshot.observations[0];
    assert.ok(Math.min(...scores)<-100);
    for (const layout of [{}, {eow:true}, {likelyCount:3}]) {
        const engine = createOneClickEngine({...layout, spinUniformWeight:0.01});
        assert.equal(engine.getSnapshot().uniform_weight,0);
        engine.dispatch({type:'initialize',time:0});
        engine.dispatch({type:'prediction-response',time:0,eowRevision:1,data:start});
        const row = engine.dispatch({type:'space',time:0}).snapshot.observations[0];
        assert.ok(Math.min(...row)<-50);
    }
});

test('Spin uses local trigram scores immediately and shuffles only within the tested rank bands', () => {
    const {send, reply, state} = session({phaseSeed:7, letterModel:'trigram'});
    const initial = state();
    assert.equal(initial.letter_model,'trigram');
    assert.equal(initial.letter_phase,'shuffle');
    assert.equal(initial.phase_seed,'7');
    assert.throws(() => session({letterPhase:'bad'}), /letterPhase/);
    for (let n = 0; n <= 4; n++) {
        const {snapshot:s, effects} = n ? send('space') : {snapshot:initial, effects:[]};
        const scores = localLetterScores(s.observations, 'trigram');
        assert.deepEqual(s.cscores, scores);
        assert.equal(s.phased_seq, s.press_seq);
        const ranked = scores.map((_,i) => i).sort((a,b) => scores[b] - scores[a]);
        const assigned = ranked.map(id => s.letters.phases[id]);
        const spaced = new SpacedArray(s.letters.num_divs_time).arr;
        assert.equal(assigned[0], spaced[0]);
        for (const [lo,hi] of [[1,4],[4,8],[8,16],[16,27]]) {
            assert.deepEqual(new Set(assigned.slice(lo,hi)), new Set(spaced.slice(lo,hi)));
        }
        assert.notDeepEqual(assigned, spaced.slice(0,27));
        const moving = send('frame', {group:'letters',ticks:7}).snapshot;
        for (const effect of effects.reverse()) {
            reply(effect, {prefix:list('zzzzzz')});
            assert.deepEqual(state().letters, moving.letters);
        }
        assert.equal(state().word_response_complete,true);
    }
});

test('Spin shuffles on commit and Undo, and reuses each permutation through speed changes and replies', () => {
    const {send, reply, state, enter} = session({phaseSeed:'7'});
    const initial = state().letters.phases;
    const initialScores = state().cscores;
    assert.deepEqual(initial, session({phaseSeed:7}).state().letters.phases);
    assert.notDeepEqual(initial, session({phaseSeed:8}).state().letters.phases);
    const commit = enter(1);
    const next = commit.snapshot.letters.phases;
    assert.notDeepEqual(next, initial);
    assert.deepEqual(commit.snapshot.cscores, initialScores);
    send('speed-change', {index:5});
    send('speed-change', {index:2});
    send('word-clock-reflow');
    assert.deepEqual(state().letters.phases, next);
    reply(commit.effects[0]);
    assert.deepEqual(state().letters.phases, next);
    const undo = enter(CLOCK_IDS.undo);
    assert.notDeepEqual(undo.snapshot.letters.phases, next);
    reply(undo.effects[0]);
    assert.deepEqual(state().letters, undo.snapshot.letters);
});

test('Spin folds each individual log likelihood once per possible length, including partial passes', () => {
    const cycle = new Spin(4,1,'all');
    const raw = [[1,-1],[2,-2],[3,-3],[4,-4],[5,-5]];
    const jobs = cycle.begin(raw);
    assert.deepEqual(jobs.map(job => job.spin.length), [0,1,2,3,4]);
    assert.deepEqual(jobs[1].rows, [[15,-15]]);
    assert.deepEqual(jobs[3].rows, [[5,-5],[7,-7],[3,-3]]);
    assert.deepEqual(jobs[0].rows, raw);
    assert.deepEqual(raw.map(row => row[0]), [1,2,3,4,5]);
    for (const {rows} of jobs) assert.equal(rows.reduce((s,row) => s + row[0],0),15);
});

test('Every divisor competes as a complete word, even for odd counts. Other lengths are completions', () => {
    for (let n = 1; n <= 12; n++) {
        for (let length = 1; length <= n; length++) {
            const cycle = new Spin(4,1,'all');
            const jobs = cycle.begin(Array.from({length:n}, () => [0]));
            let result;
            for (const {spin} of jobs.reverse()) {
                result = cycle.receive(spin, (spin.length || n) === length ? {best:list('a'.repeat(length))} : {});
            }
            assert.equal(result.length, 1);
            assert.equal(result[0].type, n % length ? 'prefix' : 'best');
            if (n % length) assert.equal(result[0].nextIndex, n % length);
        }
    }
});

test('Full and partial repeats compete on their unchanged recognition scores', () => {
    const cycle = new Spin(2,3,'all');
    const jobs = cycle.begin(Array.from({length:9}, () => [0]));
    const choices = {1:['a',-0.2], 3:['cat',-0.1], 4:['cats',-0.3], 9:['catcatcat',-0.4]};
    let result;
    for (const {spin} of jobs.reverse()) {
        const [text,logprob] = choices[spin.length || 9] ?? [];
        result = cycle.receive(spin, {best:text ? [{text,logprob}] : [], prefix:[{text:'catcatcats',logprob:-0.5}]});
    }
    assert.deepEqual(result.map(w => [w.text,w.logprob]),
        [['cats',-0.3],['catcatcats',-0.5],['cat',-0.1],['a',-0.2],['catcatcat',-0.4]]);
    assert.throws(() => createOneClickEngine({spin:true, eow:true}), TypeError);
});

test('Spin waits for the full current batch, ignores duplicates and rejects stale Enter presses', () => {
    const {send, reply, state, labels} = session({spinCompletions:2, spinComplete:2});
    assert.deepEqual(labels(), ['i','the','a','you']);
    const old = send('space').effects;
    const current = send('space').effects;
    const revision = state().layout_revision;
    const requests = current.map(effect => wordRequest(effect));
    assert.deepEqual(requests.map(r => r.lane), ['spin-0','spin-1']);
    assert.deepEqual(requests.map(r => r.input_channel.complete_prior), [0.5,1]);
    assert.deepEqual(requests.map(r => r.input_events.length), [2,1]);
    assert.deepEqual(requests.map(r => r.nbest), [200,7]);
    for (const r of requests) assert.deepEqual(r.word_config,{beam_best:8,max_active_hypotheses:320});
    reply(current[0], {prefix:list('to','tree','Tree','there','three'),best:list('we','we','as','wrong')});
    reply(current[0], {best:list('no')});
    for (const job of old) reply(job, {best:list('i')});
    send('enter');
    assert.equal(state().typed,'');
    assert.equal(state().word_response_complete,false);
    assert.equal(state().layout_revision, revision);
    reply(current[1], {best:[{text:'a',logprob:-0.5}]});
    assert.deepEqual(labels(), ['tree','there','we','a','Undo']);
    assert.equal(state().layout_revision, revision + 1);
    assert.equal(state().literal_word,null);
    assert.deepEqual(enterClockSnapshot(state(),0).enter_clocks.map(item => item.kind),
        ['completion','completion','whole_word','whole_word','undo']);
    send('idle');
    assert.deepEqual(labels(), ['tree','there','we','a','Undo']);
});

test('Blended Spin uses the next letter in the current lap. Undo clears all passes before removing words', () => {
    const {send, reply, state, labels, enter} = session({spinSearch:'all', letterPhase:'blend'});
    const commit = enter(1);
    assert.equal(commit.effects[0].left,'the ');
    reply(commit.effects[0]);
    assert.deepEqual(labels(), ['i','the','a','you','Undo']);
    let jobs;
    for (let i=0; i<5; i++) jobs = send('space').effects;
    for (const job of jobs) reply(job, {best:list('cat')});
    assert.deepEqual(labels(), ['cat','Undo']);
    assert.equal(state().letters.clocks.find(c => c.phase === 0).label,'t');
    const clear = enter(CLOCK_IDS.undo);
    assert.equal(state().observations.length,0);
    assert.equal(state().typed,'the ');
    reply(clear.effects[0]);
    const undo = enter(CLOCK_IDS.undo);
    assert.equal(state().typed,'');
    reply(undo.effects[0]);
    assert.deepEqual(labels(), ['i','the','a','you']);
});

test('A sparse row keeps complete words in their own slots and commits them once', () => {
    const {send, reply, state, enter} = session();
    let jobs;
    for (let i=0; i<9; i++) jobs = send('space').effects;
    for (const job of jobs) reply(job, {best:list('cat')});
    assert.deepEqual(state().valid_word_indices,[4,CLOCK_IDS.undo]);
    assert.equal(state().words.clocks[4].label,'cat');
    const {effects} = enter(4);
    assert.equal(state().typed,'cat ');
    assert.equal(effects.length,1);
    assert.equal(effects[0].distribs.length,0);
});

test('Spin can restore the deleted word without adding a clock, changing context or asking for extra predictions', () => {
    const {reply, state, enter, labels} = session({letterPhase:'blend'});
    reply(enter(0).effects[0], {prefix:list('saw','like','the','cat')});
    reply(enter(3).effects[0]);
    const before = state();
    const removed = enter(CLOCK_IDS.undo);
    assert.equal(removed.effects.length,1);
    assert.equal(removed.effects[0].left,'i ');
    assert.deepEqual(removed.effects[0].distribs,[]);
    reply(removed.effects[0]);
    assert.deepEqual(labels(),['i','the','a','cat','Undo']);
    const undo = state();
    assert.equal(undo.undo_hint.text,'i');
    assert.equal(undo.spin.restore_id,3);
    assert.deepEqual(undo.words.phases,before.words.phases);
    assert.deepEqual(undo.letters.phases,before.letters.phases);
    assert.deepEqual(enterClockSnapshot(undo,0).enter_clocks.map(c => c.kind),
        ['next_word','next_word','next_word','restore','undo']);
    const restored = enter(3);
    assert.equal(restored.effects.length,1);
    assert.equal(restored.effects[0].left,'i cat ');
    assert.deepEqual(state().typed_versions,before.typed_versions);
    assert.equal(state().delay_model.n_samples,before.delay_model.n_samples);
    reply(restored.effects[0]);
    assert.equal(state().spin.restore_id,undefined);
    assert.deepEqual(labels(),['i','the','a','you','Undo']);
    assert.equal(state().undo_hint.text,'cat');
});

test('Spin preserves a matching prediction in place and remembers only the latest word deleted', () => {
    const {reply, state, enter, labels} = session();
    reply(enter(0).effects[0]);
    reply(enter(1).effects[0]);
    reply(enter(CLOCK_IDS.undo).effects[0], {prefix:list('i','The','a','you')});
    assert.equal(state().spin.restore_id,1);
    assert.deepEqual(labels(),['i','the','a','you','Undo']);
    reply(enter(CLOCK_IDS.undo).effects[0]);
    assert.equal(state().spin.restore_id,0);
    assert.deepEqual(labels(),['i','the','a','you']);
    reply(enter(2).effects[0]);
    assert.equal(state().typed,'a ');
    assert.equal(state().spin.restore_id,undefined);
});

test('Spin discards Restore on the next letter, including when a reply arrives late', () => {
    const {send, reply, state, enter, labels} = session();
    reply(enter(1).effects[0]);
    const [removed] = enter(CLOCK_IDS.undo).effects;
    const [letter] = send('space').effects;
    reply(removed);
    assert.equal(state().word_response_complete,false);
    reply(letter,{best:list('a')});
    assert.equal(state().spin.restore_id,undefined);
    assert.deepEqual(labels(),['a','Undo']);
    reply(enter(CLOCK_IDS.undo).effects[0]);
    assert.equal(state().spin.restore_id,undefined);
    assert.deepEqual(labels(),['i','the','a','you']);
    reply(enter(1).effects[0]);
    reply(enter(CLOCK_IDS.undo).effects[0],{});
    assert.deepEqual(state().valid_word_indices,[3]);
    assert.equal(state().spin.restore_id,3);
    assert.equal(state().top_word,'');
    assert.equal(state().words.clocks[3].label,'the');
    const [next] = send('space').effects;
    assert.equal(state().spin.restore_id,undefined);
    reply(next,{prefix:list('there')});
    assert.deepEqual(labels(),['there','Undo']);
});

test('Spin uses one wide mixed request and undoes endpoint priors for fair comparison with folds', () => {
    const {send,reply,state} = session();
    const [job] = send('space').effects;
    const req = wordRequest(job);
    assert.equal(req.nbest,200);
    assert.deepEqual(req.word_config,{beam_best:8,max_active_hypotheses:320});
    assert.equal(req.input_channel.complete_prior,.5);
    const mass = v => ({log_retained_joint_mass:v});
    const [decoded] = wordResponse({words:{predictions:[
        {word:'a',probability:mass(-1),complete_input_probability:mass(-2-Math.LN2)},
        {word:'any',probability:mass(-1.5-Math.LN2),autocomplete_probability:mass(-1.5-Math.LN2)},
        {word:'i',probability:mass(-2),complete_input_probability:mass('-inf')}
    ]}},1,true);
    assert.deepEqual(decoded.data.best.map(w=>w.logprob),[-2]);
    assert.equal(decoded.data.prefix[0].logprob,-1.5);
    reply(job,decoded.data);
    assert.equal(state().top_word,'any');
});

test('Spin restores each event scale once across mixed, full repeat and partial repeat searches', () => {
    const cycle = new Spin(2, 2, 'all');
    const jobs = cycle.begin([[0], [0], [0]]);
    const mass = log_retained_joint_mass => ({log_retained_joint_mass});
    const decode = (length, scale, predictions) => wordResponse({words: {
        evidence: {removed_event_log_scale: scale}, predictions,
    }}, length || 3, length === 0)[0].data;
    const mixed = decode(0, 4, [
        {word: 'cat', probability: mass(-9), complete_input_probability: mass(-6 - Math.LN2)},
        {word: 'cats', probability: mass(-8), autocomplete_probability: mass(-7 - Math.LN2)},
    ]);
    const full = decode(1, 1, [{word: 'a', probability: mass(-4)}]);
    const partial = decode(2, 6, [{word: 'at', probability: mass(-8)}]);
    assert.equal(cycle.receive(jobs[2].spin, partial), null);
    assert.equal(cycle.receive(jobs[0].spin, mixed), null);
    const result = cycle.receive(jobs[1].spin, full);
    assert.deepEqual(result.map(w => [w.text, w.logprob]), [
        ['at', -2], ['cats', -3], ['cat', -2], ['a', -3],
    ]);
    assert.deepEqual(cycle.continuations.map(w => w.nextIndex), [1, 3]);
    assert.equal(partial.best[0].logprob, -8, 'reusing a cached response must not apply the scale twice');
    assert.equal(mixed.best[0].logprob, -6);
    assert.equal(cycle.receive(jobs[1].spin, full), null);
});

test('Spin varies the two limits independently and always offers four word starts', () => {
    for (const [a,b] of [[1,4],[4,1],[3,3],[2,2]]) {
        const spin = new Spin(a,b);
        const [begin] = spin.begin([]);
        assert.equal(spin.receive(begin.spin,start).length,4);
        const [job] = spin.begin([[0]]);
        const result = spin.receive(job.spin,{prefix:list('the','and','you','what'),best:list('a','i','x','y')});
        assert.equal(result.filter(w=>w.type==='prefix').length,a);
        assert.equal(result.filter(w=>w.type==='best').length,b);
        assert.deepEqual(result.map(w=>w.clock_id),Array.from({length:a+b},(_,i)=>i));
    }
    assert.throws(()=>new Spin(0,2),RangeError);
    assert.throws(()=>new Spin(2,5),RangeError);
});

test('Spin can limit search without dropping presses or waiting for skipped replies', () => {
    const rows = Array.from({length:9}, (_, i) => [i + 1, i + 1]);
    const plan = mode => new Spin(2,2,mode).begin(rows).map(e => e.spin.length);
    assert.deepEqual(plan('all'), [0,1,2,3,4,5,6,7,8]);
    assert.deepEqual(plan('twice'), [0,5,6,7,8]);
    assert.deepEqual(plan('three'), [0,3,4,5,6,7,8]);
    assert.deepEqual(plan('top2-half'), [0,3,7,8]);
    assert.throws(() => createOneClickEngine({spin:true, spinSearch:'unrecognized'}), RangeError);
    const cycle = new Spin(2,2,'top2-10');
    const jobs = cycle.begin(rows);
    assert.deepEqual(jobs.map(e => e.spin.length), [0,3,7,8]);
    assert.deepEqual(jobs[1].rows, [[12,12],[15,15],[18,18]]);
    assert.equal(cycle.receive({...jobs[0].spin, length:2}, {}), null);
    for (const {spin} of jobs.slice(1)) {
        assert.equal(cycle.receive(spin, spin.length===3 ? {best:list('cat')} : {}), null);
    }
    assert.deepEqual(cycle.receive(jobs[0].spin, {}).map(w => w.text), ['cat']);
});

test('Timing evidence distinguishes contradictory and consistent repeats', () => {
    const plan = (mode, rows) => new Spin(2,2,mode).begin(rows).map(e => e.spin.length);
    const conflict = [[0,-13],[-13,0]];
    assert.deepEqual(plan('top2-10', conflict), [0]);
    assert.deepEqual(plan('top2-16', conflict), [0,1]);
    assert.deepEqual(plan('timing20', [[0,-80],[-80,0]]), [0]);
    assert.deepEqual(plan('top2-10', [[0,-80],[0,-80]]), [0,1]);
    for (const mode of ['timing20','top2-half','three','twice','top2-10','top2-16']) {
        assert.deepEqual(plan(mode, []), [0]);
        assert.deepEqual(plan(mode, [[1]]), [0]);
    }
});
