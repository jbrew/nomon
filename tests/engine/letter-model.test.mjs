import test from 'node:test';
import assert from 'node:assert/strict';
import {createOneClickEngine} from '../../js/oneclick/engine/index.mjs';
import {localLetterScores} from '../../js/oneclick/engine/letter-model.mjs';
import {alphabet, probabilities} from '../../js/oneclick/engine/letter-tables.mjs';

const click = weights => Array.from(alphabet, c => Math.log(weights[c] ?? 0));
const exact = c => click({[c]: 1});
const probability = (scores, c) => Math.exp(scores[alphabet.indexOf(c)]);
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} differs from ${b}`);

test('local tables cover all letters, apostrophes and word boundaries without sentence-start bias', () => {
    assert.equal(Object.keys(probabilities).length, 28 * 28);
    for (const first of ' ' + alphabet) for (const second of ['', ...alphabet]) {
        const row = probabilities[first + second];
        assert.equal(row.length, 27);
        assert.ok(row.every(p => p > 0 && p < 1));
        close(row.reduce((a, b) => a + b, 0), 1);
    }
    for (const model of ['bigram', 'trigram']) {
        close(probability(localLetterScores([], model), 't'), 0.150089691);
    }
    const n = exact('n'), i = exact('i');
    close(probability(localLetterScores([n], 'bigram'), 'g'), 0.18580593);
    close(probability(localLetterScores([n], 'trigram'), 'o'), 0.572194044);
    close(probability(localLetterScores([i, n], 'trigram'), 'g'), 0.567882702);
    assert.deepEqual(localLetterScores([i, n], 'bigram'), localLetterScores([n], 'bigram'));
    assert.deepEqual(localLetterScores([exact("'"), i, n], 'trigram'), localLetterScores([i, n], 'trigram'));
});

test('trigrams marginalize both uncertain presses even at very small likelihoods', () => {
    const a = click({i: 0.25, a: 0.75}).map(v => v - 10000);
    const b = click({n: 0.6, t: 0.4}).map(v => v - 5000);
    const scores = localLetterScores([a,b], 'trigram');
    for (const [i, logp] of scores.entries()) {
        const p = probabilities;
        close(Math.exp(logp), 0.15*p.in[i] + 0.10*p.it[i] + 0.45*p.an[i] + 0.30*p.at[i]);
    }
});

test('explicit bigram and trigram keep their unshuffled local placement through word replies', () => {
    assert.throws(() => createOneClickEngine({letterModel:'bad'}), /letterModel/);
    for (const config of [{}, {top5:true}, {top6:true}, {likelyCount:3}]) for (const letterModel of ['bigram','trigram']) {
        const engine = createOneClickEngine({...config, letterModel, phaseSeed:23});
        const send = (type, fields = {}) => engine.dispatch({type, time:0, ...fields});
        const reply = () => send('prediction-response', {data:{prefix:[{text:'zoo',logprob:0}]}});
        assert.deepEqual(send('initialize').effects.map(e => e.type), ['predict-words']);
        const initial = reply().snapshot;
        assert.ok(initial.ready);
        assert.equal(initial.letter_model, letterModel);
        assert.equal(initial.phase_seed, undefined);
        assert.equal(initial.letters.clocks.find(c => c.phase === 0).label, 't');
        const press = send('space').snapshot;
        assert.equal(press.phased_seq, press.press_seq);
        assert.deepEqual(press.cscores, localLetterScores(press.observations, initial.letter_model));
        const moving = send('frame', {group:'letters',ticks:5}).snapshot;
        assert.deepEqual(reply().snapshot.letters, moving.letters);
        assert.deepEqual(send('character-response', {index:0, data:{results:[]}}).snapshot.letters, moving.letters);
    }
});

test('Blended Spin and EOW give the selected local model 10% and use it alone without continuations', () => {
    for (const layout of ['spin','eow']) for (const letterModel of ['bigram','trigram']) {
        const engine = createOneClickEngine({[layout]:true, letterModel, letterPhase:layout === 'spin' ? 'blend' : null});
        const send = (type, fields = {}) => engine.dispatch({type, time:0, ...fields});
        for (let n = 0; n <= 3; n++) {
            const pending = send(n ? 'space' : 'initialize');
            const fallback = localLetterScores(pending.snapshot.observations, letterModel);
            const prefix = n < 3 ? [{text:'zoo', logprob:-1}] : [];
            for (const {spin, eowRevision} of pending.effects) {
                send('prediction-response', {spin, eowRevision, data:{prefix}});
            }
            const state = engine.getSnapshot();
            assert.ok(state.word_response_complete);
            if (n === 3) assert.deepEqual(state.cscores, fallback);
            else for (const c of alphabet) {
                close(probability(state.cscores, c), 0.1 * probability(fallback, c) + (c === 'zoo'[n] ? 0.9 : 0));
            }
        }
    }
});
