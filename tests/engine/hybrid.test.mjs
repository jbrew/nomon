import assert from 'node:assert/strict';
import test from 'node:test';
import {HybridLetters, compileUnigrams} from '../../js/oneclick/engine/hybrid.mjs';
import {unigrams} from '../../js/oneclick/engine/hybrid-words.mjs';
import {alphabet} from '../../js/oneclick/engine/letter-tables.mjs';
import {localLetterScores, shuffleLetterRanks} from '../../js/oneclick/engine/letter-model.mjs';
import {SpacedArray} from '../../js/oneclick/engine/math.mjs';
import {createOneClickEngine, CLOCK_IDS} from '../../js/oneclick/engine/index.mjs';

const dot = (a,b) => a.reduce((z,x,i) => z+x*b[i],0);
const sum = a => a.reduce((x,y) => x+y,0);
const exact = text => Array.from(text, c => Array.from(alphabet, x => x === c ? 0 : -Infinity));
const winner = scores => alphabet[scores.indexOf(Math.max(...scores))];
const close = (a,b) => assert.ok(Math.abs(a-b)<1e-10, a+' differs from '+b);

// Independent enumeration. Compute the joint mass from scratch for every
// possible first return, multiplying all clicks at each folded position.
function enumerate(rows, words, rate) {
    const n = rows.length;
    const evidence = rows.map(row => row.map(Math.exp));
    const tri = Array.from({length:n+1}, (_,i) => localLetterScores(rows.slice(0,i),'trigram').map(Math.exp));
    function ordinary(i) {
        const active = words.filter(([word]) => word.length > i);
        if (!active.length) return tri[i];
        const total = sum(active.map(([,p]) => p));
        const fallback = evidence.slice(0,i).reduce((z,row,j) => z*dot(row,tri[j]),1);
        const votes = tri[i].map(v => v*fallback);
        for (const [word,p] of active) {
            const fit = evidence.slice(0,i).reduce((z,row,j) => z*row[alphabet.indexOf(word[j])],1);
            votes[alphabet.indexOf(word[i])] += 9*p*fit/total;
        }
        return votes.map(x => x/sum(votes));
    }
    const first = (m) => evidence.slice(0,m).reduce((z,row,j) => z*dot(row,ordinary(j)),1);
    const votes = ordinary(n).map(p => p*first(n)*(1-rate)**n);
    for (let length=1; length<=n; length++) {
        let mass = (1-rate)**(length-1)*rate*first(length);
        const slots = evidence.slice(0,length).map(row => row.map(x => x/sum(row)));
        for (let i=length; i<n; i++) {
            slots[i%length] = slots[i%length].map((x,c) => x*evidence[i][c]);
        }
        for (const slot of slots) mass *= sum(slot);
        const next = slots[n%length];
        next.forEach((v,c) => votes[c] += mass*v/sum(next));
    }
    return votes.map(x => x/sum(votes));
}

test('hybrid probabilities match all possible lengths including partial passes and multiple spins', () => {
    const table = compileUnigrams('a 4096\naa 8192\naab 4096\nb 4096\nbab 8192');
    const words = [['a',.1],['aa',.01],['aab',.1],['b',.1],['bab',.01]];
    for (const rate of [0,.05,.2]) {
        const model = new HybridLetters(table,rate);
        const rows = [];
        for (const c of 'aabaabaabaa') {
            const forecast = model.scores(rows);
            const expected = enumerate(rows,words,rate);
            forecast.forEach((v,i) => close(Math.exp(v),expected[i]));
            assert.deepEqual(model.scores(rows),forecast);
            const shifted = rows.map((row,j) => row.map(v => v-10000*j));
            new HybridLetters(table,rate).scores(shifted).forEach((v,i) => close(Math.exp(v),expected[i]));
            rows.push(Array.from(alphabet, k => Math.log(k===c ? .9 : k==='a'||k==='b' ? .09 : .0004)));
        }
    }
});

test('full prefixes distinguish hell from well and repeated unknown spellings reuse earlier clicks', () => {
    const model = new HybridLetters(unigrams);
    const a = model.scores(exact('hell'));
    assert.equal(winner(a),'o');
    assert.ok(Math.exp(a[alphabet.indexOf('o')])>.7);
    assert.notDeepEqual(a,model.scores(exact('well')));
    assert.equal(winner(model.scores(exact('qxzqxzq'))),'x');
    assert.equal(winner(model.scores(exact('qxzqxzqxz'))),'q');
    const long = model.scores(exact("qx'z".repeat(25)));
    assert.ok(long.every(Number.isFinite));
    close(sum(long.map(Math.exp)),1);
    assert.deepEqual(model.scores([]),new HybridLetters(unigrams).scores([]));
});

test('Original, Top, Top5, Top6 and Likely use immediate seeded Hybrid with no implicit restarts', () => {
    for (const layout of [{wordsPerLetter:1}, {wordsPerLetter:2}, {wordsPerLetter:3}, {top5:true}, {top6:true}, {likelyCount:3}]) {
        const options = {...layout,phaseSeed:23,rotateIndex:2};
        const engine = createOneClickEngine(options);
        assert.deepEqual(engine.getSnapshot(),createOneClickEngine({...options,letterModel:'hybrid'}).getSnapshot());
        const send = (type,fields={}) => engine.dispatch({time:0,type,...fields});
        const reply = () => send('prediction-response',{data:{prefix:[{text:'zzzzzz',logprob:0}]}}).snapshot;
        const check = (s,revision) => {
            assert.equal(s.letter_model,'hybrid');
            assert.equal(s.letter_phase,'shuffle');
            assert.equal(s.phase_seed,'23');
            assert.equal(s.phased_seq,s.press_seq);
            assert.deepEqual(s.cscores,new HybridLetters(unigrams,0).scores(s.observations));
            const ranked = s.cscores.map((_,i)=>i).sort((a,b)=>s.cscores[b]-s.cscores[a]);
            shuffleLetterRanks(ranked,'23',revision);
            assert.deepEqual(ranked.map(i=>s.letters.phases[i]),
                new SpacedArray(s.letters.num_divs_time).arr.slice(0,27));
        };
        assert.deepEqual(send('initialize').effects.map(e=>e.type),['predict-words']);
        const start = reply();
        check(start,1);
        for (let i=0;i<3;i++) {
            const {effects,snapshot:s} = send('space');
            assert.deepEqual(effects.map(e=>e.type),['predict-words']);
            assert.equal(s.word_response_complete,false);
            check(s,i+2);
            send('speed-change',{index:5});
            assert.deepEqual(send('speed-change',{index:2}).snapshot.letters.phases,s.letters.phases);
            const moving = send('frame',{group:'letters',ticks:5}).snapshot.letters;
            assert.deepEqual(reply().letters,moving);
            assert.deepEqual(send('word-clock-reflow').snapshot.letters,moving);
        }
        for (const [id,revision] of [[CLOCK_IDS.literal,5],[CLOCK_IDS.undo,6]]) {
            const w = engine.getSnapshot().words;
            const {snapshot:s} = send('enter',{time:w.latest_time+w.period*(.5-w.phases[id]/w.num_divs_time)});
            assert.equal(s.last_selection.id,id);
            assert.deepEqual(s.cscores,start.cscores);
            check(s,revision);
            assert.deepEqual(reply().letters,s.letters);
        }
    }
});

test('Spin Hybrid advances once per press, independent of word replies and reflows', () => {
    const engine = createOneClickEngine({spin:true,phaseSeed:1});
    assert.deepEqual(engine.getSnapshot(),createOneClickEngine({spin:true,letterModel:'hybrid',phaseSeed:1}).getSnapshot());
    const send = (type,fields={}) => engine.dispatch({time:0,type,...fields});
    const answer = ({spin}) => send('prediction-response',{spin,data:{prefix:[{text:'abcdefg',logprob:0}]}});
    const initial = answer(send('initialize').effects[0]).snapshot;
    assert.equal(initial.letter_model,'hybrid');
    assert.equal(initial.letter_phase,'shuffle');
    for (let j=1;j<=4;j++) {
        const {effects,snapshot:s} = send('space');
        assert.equal(s.phased_seq,s.press_seq);
        assert.equal(s.word_response_complete,false);
        assert.deepEqual(s.cscores,new HybridLetters(unigrams).scores(s.observations));
        assert.equal(s.letters.phases[s.cscores.indexOf(Math.max(...s.cscores))],0);
        assert.ok(effects.every(e => e.type==='predict-words'));
        for (const effect of effects.reverse()) {
            const after = answer(effect).snapshot;
            assert.deepEqual(after.cscores,s.cscores);
            assert.deepEqual(after.letters,s.letters);
        }
        send('speed-change',{index:5});
        assert.deepEqual(send('speed-change',{index:2}).snapshot.cscores,s.cscores);
    }
    for (const id of [CLOCK_IDS.undo,0]) {
        const w = engine.getSnapshot().words;
        const action = send('enter',{time:w.latest_time+w.period*(.5-w.phases[id]/w.num_divs_time)});
        assert.equal(action.snapshot.last_selection.id,id);
        assert.deepEqual(action.snapshot.cscores,initial.cscores);
        answer(action.effects[0]);
    }
});
