import assert from 'node:assert/strict';
import test from 'node:test';
import {CLOCK_IDS, createOneClickEngine} from '../../js/oneclick/engine/index.mjs';
import {Spin} from '../../js/oneclick/engine/spin.mjs';
import {enterClockSnapshot} from '../../js/oneclick/experiment.mjs';
import {wordRequest} from '../../js/oneclick/textslinger-transport.mjs';

const list = (...words) => words.map((text, i) => ({text, logprob: -i}));
const start = {prefix: list('i','the','a','you','then')};

function session() {
    const engine = createOneClickEngine({spin:true});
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

test('Spin folds each individual log likelihood once per possible length, including partial passes', () => {
    const cycle = new Spin(1);
    const raw = [[1,-1],[2,-2],[3,-3],[4,-4],[5,-5]];
    const jobs = cycle.begin(raw);
    assert.deepEqual(jobs.map(job => job.spin.length), [0,1,2,3,4,5]);
    assert.deepEqual(jobs[1].rows, [[15,-15]]);
    assert.deepEqual(jobs[3].rows, [[5,-5],[7,-7],[3,-3]]);
    assert.deepEqual(jobs[0].rows, jobs[5].rows);
    assert.deepEqual(raw.map(row => row[0]), [1,2,3,4,5]);
    for (const {rows} of jobs) assert.equal(rows.reduce((s,row) => s + row[0],0),15);
});

test('Every divisor competes as a complete word, even for odd counts. Other lengths are completions', () => {
    for (let n = 1; n <= 12; n++) {
        for (let length = 1; length <= n; length++) {
            const cycle = new Spin(1);
            const jobs = cycle.begin(Array.from({length:n}, () => [0]));
            let result;
            for (const {spin} of jobs.reverse()) {
                result = cycle.receive(spin, spin.length === length ? {best:list('a'.repeat(length))} : {});
            }
            assert.equal(result.length, 1);
            assert.equal(result[0].type, n % length ? 'prefix' : 'best');
            if (n % length) assert.equal(result[0].nextIndex, n % length);
        }
    }
});

test('Each return costs one factor, with no charge for finishing the first pass', () => {
    function score(penalty) {
        const cycle = new Spin(penalty);
        const jobs = cycle.begin(Array.from({length:9}, () => [0]));
        const choices = {1:'a', 3:'cat', 4:'cats', 9:'catcatcat'};
        let result;
        for (const {spin} of jobs) {
            const word = choices[spin.length];
            result = cycle.receive(spin, {best:word ? list(word) : [], prefix:list('catcatcats')});
        }
        return result.map(w => [w.text, w.logprob]);
    }
    assert.deepEqual(score(1), [['catcatcats',0],['cats',0],['a',0],['cat',0]]);
    assert.deepEqual(score(0.5), [['catcatcats',0],['cats',Math.log(0.25)],['catcatcat',0],['cat',Math.log(0.25)]]);
    assert.deepEqual(score(0), [['catcatcats',0],['catcatcat',0]]);
    for (const p of [-1,1.1,NaN]) assert.throws(() => createOneClickEngine({spin:true, spinPenalty:p}), RangeError);
    assert.throws(() => createOneClickEngine({spin:true, eow:true}), TypeError);
});

test('Spin waits for the full current batch, ignores duplicates and rejects stale Enter presses', () => {
    const {send, reply, state, labels} = session();
    assert.equal(state().spin.penalty, 1);
    assert.deepEqual(labels(), ['i','the','a','you']);
    const old = send('space').effects;
    const current = send('space').effects;
    const revision = state().layout_revision;
    assert.deepEqual(current.map(effect => wordRequest(effect).lane), ['spin-0','spin-1','spin-2']);
    assert.deepEqual(current.map(effect => wordRequest(effect).input_channel.complete_prior), [0,1,1]);
    assert.deepEqual(current.map(effect => wordRequest(effect).input_events.length), [2,1,2]);
    reply(current[2], {best:list('we','we','as','wrong')});
    reply(current[2], {best:list('no')});
    reply(current[0], {prefix:list('to','tree','Tree','there','three')});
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
    const {send, reply, state, labels, enter} = session();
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
    assert.deepEqual(state().valid_word_indices,[2,CLOCK_IDS.undo]);
    assert.equal(state().words.clocks[2].label,'cat');
    const {effects} = enter(2);
    assert.equal(state().typed,'cat ');
    assert.equal(effects.length,1);
    assert.equal(effects[0].distribs.length,0);
});
