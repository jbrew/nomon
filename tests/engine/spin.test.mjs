import assert from 'node:assert/strict';
import test from 'node:test';
import {CLOCK_IDS, createOneClickEngine} from '../../js/oneclick/engine/index.mjs';
import {Spin} from '../../js/oneclick/engine/spin.mjs';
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
    const first = effects.pop();
    const results = effects.map(({left}) => ({token:left, logProb:-3}));
    for (const {index} of effects) send('character-response', {index, data:{results}});
    reply(first);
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
    assert.deepEqual(state().spin, {revision:1, completions:4, complete:1, search:'top2-half'});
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
    assert.deepEqual(current.map(effect => wordRequest(effect).lane), ['spin-0','spin-1']);
    assert.deepEqual(current.map(effect => wordRequest(effect).input_channel.complete_prior), [0.5,1]);
    assert.deepEqual(current.map(effect => wordRequest(effect).input_events.length), [2,1]);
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

test('Partial passes use the next letter in the current lap. Undo clears all passes before removing words', () => {
    const {send, reply, state, labels, enter} = session({spinSearch:'all'});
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

test('Spin uses one wide mixed request and undoes endpoint priors for fair comparison with folds', () => {
    const {send,reply,state} = session();
    const [job] = send('space').effects;
    const req = wordRequest(job);
    assert.equal(req.nbest,1000);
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
