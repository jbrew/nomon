import assert from 'node:assert/strict';
import test from 'node:test';
import {CLOCK_IDS, createOneClickEngine} from '../../js/oneclick/engine/index.mjs';

const next = ['i','the','a','and','it','to','you','of'];
const options = words => words.map((text, rank) => ({text, rank, logprob: -rank}));
function session() {
    const engine = createOneClickEngine({eow:true, rotateIndex:2, wordRotateIndex:5});
    const state = engine.getSnapshot;
    let time = 0;
    const send = (type, fields = {}) => engine.dispatch({type, time, ...fields});
    const predict = (prefix = [], best = [], eowRevision = state().eow.revision) =>
        send('prediction-response', {eowRevision, data:{prefix:options(prefix), best:options(best)}});
    const complete = (words, eowRevision = state().eow.revision) =>
        send('eow-response', {eowRevision, data:{best:options(words)}});
    const labels = () => state().valid_word_indices.map(i => state().words.clocks[i].label);
    const press = (group, id) => {
        const g = state()[group];
        assert.ok(g.clocks[id].active, 'clock ' + id + ' must be active in ' + group);
        const ticks = (Math.floor(g.num_divs_time/2) - g.phases[id] + g.num_divs_time) % g.num_divs_time || g.num_divs_time;
        time += 0.04 * ticks;
        for (const group of ['letters','words']) send('frame',{group, ticks});
        time += g.period/2 - state()[group].phases[id]*0.04;
        return send(group === 'words' ? 'enter' : 'space');
    };
    const enter = id => press('words',id);
    const space = id => press('letters',id);
    const open = () => enter(CLOCK_IDS.command);
    const {effects} = send('initialize');
    assert.equal(effects.at(-1).eowRevision,1);
    for (const {index} of effects.slice(0,-1)) send('character-response',{index, data:{results:[]}});
    predict(next);
    return {state,send,predict,complete,labels,enter,space,open};
}

test('EOW offers three words plus More, with no idle settings or empty Undo', () => {
    const {state,send,predict,labels,enter,space,open} = session();
    assert.deepEqual(labels(), ['i','the','a','More']);
    const before = state();
    assert.deepEqual(send('idle').snapshot,before);
    assert.deepEqual(open().effects,[]);
    assert.deepEqual(labels(),['and','it','to','you']);
    assert.deepEqual(state().letters.clocks.filter(c => c.active).map(c => c.label), ['Go back','Settings']);
    assert.deepEqual(space(1).effects,[]);
    assert.deepEqual(labels(), ['i','the','a','More']);
    open();
    assert.equal(enter(2).snapshot.typed,'to ');
    predict(next);
    assert.equal(state().delay_model.n_samples,1);
    open();
    assert.equal(state().undo_hint.text,'to');
    assert.equal(space(0).snapshot.typed,'');
    assert.equal(state().delay_model.n_samples,0);
    predict([]);
    assert.deepEqual(labels(),['More']);
    open();
    assert.deepEqual(labels(),[]);
    send('speed-change',{group:'words',index:19});
    space(1);
    assert.deepEqual(labels(),['More']);
});

test('EOW freezes complete words, excludes duplicates, and preserves the spelling on Back and Settings', () => {
    const {state,send,predict,complete,labels,enter,space,open} = session();
    space(19);
    const mixed = () => predict(['that','the','too'],['a','b','c','d','e']);
    complete(['T','b','B','too','x']);
    mixed();
    assert.deepEqual(labels(),['that','a','the','End of word']);
    const original = state();
    open();
    assert.deepEqual(labels(),['b','x','c','t']);
    assert.equal(state().valid_word_indices.at(-1),CLOCK_IDS.literal);
    assert.equal(state().letters.clocks.length,4);
    assert.equal(state().delay_model.n_samples,0);
    send('speed-change',{group:'letters',index:18});
    const actions = state().letters.clocks;
    assert.equal(new Set(actions.map(c=>c.phase)).size,4);
    send('speed-change',{group:'letters',index:2});
    assert.deepEqual(space(2).effects,[]);
    assert.equal(state().last_selection.command,'settings');
    assert.deepEqual(state().observations,original.observations);
    open();
    space(1);
    assert.deepEqual(state().observations,original.observations);
    open();
    assert.equal(enter(1).snapshot.typed,'x ');
    predict(next);
    space(5);
    complete([]);
    predict([]);
    open();
    assert.deepEqual(labels(),['f']);
    space(0);
    assert.equal(state().typed,'x ');
    assert.equal(state().observations.length,0);
    assert.equal(state().delay_model.n_samples,1);
});

test('EOW ignores superseded responses, late searches and presses during a bounded wait', () => {
    const {state,send,predict,complete,labels,space,open} = session();
    space(19);
    const old = state().eow.revision;
    space(7);
    complete(['we'],old);
    predict(['old'],[],old);
    assert.equal(state().word_response_complete,false);
    assert.equal(state().eow.complete_ready,false);
    const ready = predict(['this','that','these'],['my','he','go']);
    const at = state().eow.revision;
    assert.deepEqual(ready.snapshot.valid_word_indices,[0,1,2,CLOCK_IDS.command]);
    open();
    assert.equal(state().eow.view,'waiting');
    const waiting = state();
    for (const event of ['space','enter']) assert.deepEqual(send(event).snapshot,waiting);
    send('eow-timeout',{eowRevision:old});
    assert.deepEqual(state(),waiting);
    send('eow-timeout',{eowRevision:at});
    const menu = state();
    assert.deepEqual(labels(),['he','go','th']);
    complete(['it','up','do']);
    assert.deepEqual(state(),menu);
    send('word-clock-reflow');
    assert.deepEqual(state().words.phases,menu.words.phases);
});

test('EOW Spell again multiplies aligned letter likelihoods and clears evidence on Undo or commit', () => {
    const {state,predict,complete,enter,space,open} = session();
    // The second pass uses the same jitter at a different absolute time.
    const close = (actual, expected) => {
        assert.equal(actual.length,expected.length);
        for (const [i,row] of expected.entries()) {
            row.forEach((v,j) => assert.ok(Math.abs(actual[i][j]-v) < 1e-9));
        }
    };
    const type = id => {
        const result = space(id);
        const [effect] = result.effects;
        assert.equal(effect.distribs.length,state().observations.length);
        assert.deepEqual(effect.distribs.map(d=>d.distrib.map(v=>v.logProb)),state().observations);
        complete([]);
        predict(['this','that','the']);
        return result.snapshot.observations;
    };
    type(19);
    const first = type(7);
    open();
    space(3);
    assert.equal(state().eow.repeat_length,2);
    assert.equal(state().typed,'');
    predict(next);
    const prefix = type(19);
    close(prefix,[first[0]]);
    const combined = type(7);
    close(combined,first.map(row=>row.map(v=>2*v)));
    assert.equal(state().literal_word.text,'th');
    const longer = type(4);
    close(longer.slice(0,2),first);
    open();
    space(0);
    assert.equal(state().eow.repeat_length,0);
    predict(next);
    type(19);
    open();
    space(3);
    predict(next);
    type(19);
    open();
    enter(CLOCK_IDS.literal);
    assert.equal(state().typed,'t ');
    assert.equal(state().eow.repeat_length,0);
    assert.equal(state().delay_model.n_samples,1);
});
