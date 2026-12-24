import assert from 'node:assert/strict';
import test from 'node:test';
import {CLOCK_IDS, createOneClickEngine} from '../../js/oneclick/engine/index.mjs';
import {SpacedArray, UserDelayModel} from '../../js/oneclick/engine/math.mjs';
import {localLetterScores} from '../../js/oneclick/engine/letter-model.mjs';
import {HybridLetters} from '../../js/oneclick/engine/hybrid.mjs';
import {unigrams} from '../../js/oneclick/engine/hybrid-words.mjs';
import {shuffleSpinRanks} from '../../js/oneclick/engine/spin.mjs';
import {wordRequest, wordResponse} from '../../js/oneclick/textslinger-transport.mjs';

const next = ['i','the','a','and','it','to','you','of'];
const options = words => words.map((text, rank) => ({text, rank, logprob: -rank}));
function session(letterPhase = null, wordPhase = null, letterModel, phaseSeed = 0, uniformWeight) {
    const engine = createOneClickEngine({eow:true, rotateIndex:2, wordRotateIndex:5, letterModel, letterPhase, wordPhase, phaseSeed, uniformWeight});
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
    assert.equal(effects.length, 1);
    predict(next);
    return {state,send,predict,complete,labels,enter,space,open};
}

test('successive EOW menu Undos roll back word learning without undoing a cleared spelling', () => {
    const {state,enter,space,open,predict,complete} = session();
    const start = state().delay_model;
    enter(0); predict(next);
    const first = state().delay_model;
    enter(0); predict(next);
    const second = state().delay_model;
    space(1); predict(next); complete([]);
    const undo = () => {open(); space(0); predict(next);};
    undo();
    assert.deepEqual(state().delay_model,second);
    undo();
    assert.deepEqual(state().delay_model,first);
    undo();
    assert.deepEqual(state().delay_model,start);
});

function checkPhaseOrder({letters}, leading) {
    const spaced = new SpacedArray(letters.num_divs_time).arr;
    const labels = spaced.slice(0, leading.length).map(phase => letters.clocks.find(c => c.phase === phase).label);
    assert.equal(labels.join(''), leading);
}

test('EOW defaults to immediate shuffled Hybrid without implicit restarts or later word-driven jumps', () => {
    const {state,send,space,predict,complete,enter,open} = session(null,null,undefined,43);
    const check = () => {
        const s = state();
        assert.equal(s.letter_model,'hybrid');
        assert.equal(s.phase_seed,'43');
        assert.equal(s.phased_seq,s.press_seq);
        assert.deepEqual(s.cscores,new HybridLetters(unigrams,0).scores(s.observations));
        const ranked = s.cscores.map((_,i)=>i).sort((a,b)=>s.cscores[b]-s.cscores[a]);
        shuffleSpinRanks(ranked,'43',s.eow.revision);
        assert.deepEqual(ranked.map(i=>s.letters.phases[i]),
            new SpacedArray(s.letters.num_divs_time).arr.slice(0,ranked.length));
    };
    check();
    for (const id of [2,14,2,14]) {
        space(id);
        assert.equal(state().word_response_complete,false);
        check();
        const moving = send('frame',{group:'letters',ticks:4}).snapshot.letters;
        predict(['cocoz']);
        complete([]);
        assert.deepEqual(state().letters,moving);
    }
    // "coco" is a prefix of "coconut", not the second pass through "co".
    const s = state();
    assert.notDeepEqual(s.cscores,new HybridLetters(unigrams).scores(s.observations));
    open();
    space(1);
    check();
    enter(0);
    check();
    const moving = send('frame',{group:'letters',ticks:4}).snapshot.letters;
    predict(['zoo']);
    assert.deepEqual(state().letters,moving);
});

test('Bonaker letter-only timing rotates all EOW letters together at speed 2 and leaves menu phases alone', () => {
    const original = session(), tuned = session('bonaker');
    const both = action => [original,tuned].forEach(action);
    const check = shift => {
        const a = original.state(), b = tuned.state();
        assert.deepEqual(b.letters.phases, a.letters.phases.map(p => (p + shift) % a.letters.num_divs_time));
        assert.deepEqual(b.valid_word_indices.map(i => b.words.phases[i]), a.valid_word_indices.map(i => a.words.phases[i]));
        assert.equal(b.letters.period, a.letters.period);
        assert.deepEqual(b.literal_word, a.literal_word);
    };
    check(85);
    both(s => s.send('speed-change',{group:'letters',index:5}));
    check(0);
    both(s => s.send('speed-change',{group:'letters',index:2}));
    check(85);
    both(s => {s.space(19);s.predict(['the','to']);s.complete([]);});
    check(80);
    both(s => s.open());
    check(0);
    both(s => s.space(1));
    check(80);
    both(s => {s.open();s.space(3);s.predict(next);});
    check(96);
    both(s => {s.space(19);s.predict(['the','to']);});
    check(96);
    both(s => {s.space(7);s.predict(['the','there']);});
    check(80);
    both(s => {s.enter(0);s.predict(next);});
    check(85);
});

test('Joint timing rotates Enter and menu rows independently without changing their gaps', () => {
    const {state,enter,open,space,predict,complete,send} = session('bonaker','bonaker');
    const phases = group => state()[group].clocks.filter(c => c.active).map(c => c.phase);
    assert.equal(state().letters.phases[19],85);
    assert.deepEqual(phases('words'),[22,44,67,90]);
    open();
    assert.deepEqual(phases('words'),[32,54,77,9]);
    assert.deepEqual(phases('letters'),[0,45]); // No Undo at sentence start.
    space(1);
    enter(0);
    predict(next);
    open();
    assert.deepEqual(phases('letters'),[85,24,54]);
    space(1);
    space(19);
    predict(['the','this','to']);
    complete(['a','b','c']);
    assert.deepEqual(phases('words'),[90,21,44,67]);
    open();
    assert.deepEqual(phases('letters'),[16,38,61,84]);
    assert.deepEqual(phases('words'),[78,9,32,55]);
    send('frame',{group:'words',ticks:3});
    send('word-clock-reflow');
    assert.deepEqual(phases('words'),[81,12,35,58]);
    space(1);
    assert.deepEqual(phases('words'),[90,21,44,67]);
    send('speed-change',{group:'words',index:6});
    open();
    assert.equal(phases('words')[0],0);
    assert.equal(phases('letters')[0],0);
    send('speed-change',{group:'words',index:5});
    space(1);
    assert.equal(phases('words')[0],90);
});

test('Bonaker word timing uses active row sizes and works independently of letter timing', () => {
    for (const [count,main,menu] of [[0,0,84],[1,44,84],[2,29,38],[3,90,78]]) {
        const {state,space,predict,complete,open} = session(null,'bonaker');
        const positions = () => state().valid_word_indices.map(i => state().words.phases[i]);
        assert.equal(state().letters.phases[19],0);
        space(19);
        predict(['these','this','the'].slice(0,count));
        complete(['a','b','c'].slice(0,count));
        assert.equal(positions()[0],main);
        open();
        assert.equal(positions()[0],menu);
        assert.equal(new Set(positions()).size,count+1);
    }
});

test('Blended EOW uses first letters at each word boundary and the local start row while loading', () => {
    const {state,send,enter,space,open,predict} = session(null,null,'bigram');
    checkPhaseOrder(state(), 'itaws');
    const {effects} = enter(0);
    assert.equal(effects.length, 1);
    assert.equal(effects[0].left, 'i ');
    assert.deepEqual(state().cscores, localLetterScores([], 'bigram'));
    predict(['want','am','will']);
    checkPhaseOrder(state(), 'wa');
    const {cscores} = state();
    assert.ok(Math.abs(Math.exp(cscores[1]) - 0.1 * Math.exp(localLetterScores([], 'bigram')[1])) < 1e-12);
    send('speed-change', {group:'letters',index:5});
    checkPhaseOrder(state(), 'wa');
    open();
    space(1);
    assert.deepEqual(state().cscores, cscores);
    open();
    space(0);
    predict([]);
    checkPhaseOrder(state(), 'tai');
    assert.deepEqual(state().cscores, localLetterScores([], 'bigram'));
});

test('EOW sums all continuing word mass by next letter and mixes in normalized bigrams', () => {
    const {state,send,labels,space,open,complete} = session(null,null,'bigram');
    const {effects} = space(19);
    assert.deepEqual(effects.map(e => e.type), ['predict-words']);
    const {eowRevision} = effects[0];
    // An exact word dominates. Only the hidden tail of the list supports E.
    const entries = [['t',1],['the',0.20],['too',0.18],["t's",0.09]];
    for (let i = 0; i < 196; i++) {
        entries.push(['wE' + String.fromCharCode(97 + Math.floor(i/14), 97 + i%14), 0.003]);
    }
    const predictions = entries.map(([word, weight], i) => ({word, probability:{
        log_retained_joint_mass: i === 0 ? -1 : -12000 + Math.log(weight)}}));
    const [{data}] = wordResponse({words:{predictions}}, 1);
    assert.deepEqual(send('prediction-response', {eowRevision, data}).effects, []);
    assert.deepEqual(labels(), ['t','the','too','End of word']);
    checkPhaseOrder(state(), "eho'");
    const {cscores,letters,observations} = state();
    const prior = localLetterScores(observations, 'bigram').map(Math.exp);
    const total = 0.20 + 0.18 + 0.09 + 196 * 0.003;
    assert.ok(Math.abs(Math.exp(cscores[4]) - (0.9 * 196 * 0.003/total + 0.1 * prior[4])) < 1e-12);
    assert.ok(Math.abs(Math.exp(cscores[23]) - 0.1 * prior[23]) < 1e-12);
    assert.ok(Math.abs(cscores.reduce((sum, v) => sum + Math.exp(v), 0) - 1) < 1e-12);
    complete(['a','i']);
    assert.deepEqual(state().letters.phases, letters.phases);
    open();
    space(1);
    assert.deepEqual(state().cscores, cscores);
    assert.deepEqual(state().observations, observations);
    checkPhaseOrder(state(), "eho'");
});

test('EOW falls back to the transition model with no usable continuation', () => {
    const {state,space,predict} = session(null,null,'trigram');
    space(19);
    predict(['t-'], ['a','i']);
    assert.deepEqual(state().cscores, localLetterScores(state().observations, 'trigram'));
    space(7);
    predict([]);
    assert.deepEqual(state().cscores, localLetterScores(state().observations, 'trigram'));
});

test('EOW uses the same search budget for 200 mixed and seven complete candidates', () => {
    const {space} = session();
    const effect = space(19).effects.find(e => e.type === 'predict-words');
    const complete = wordRequest(effect, true);
    assert.deepEqual(complete.word_config, {beam_best: 8, max_active_hypotheses: 320});
    assert.equal(complete.nbest, 7);
    assert.equal(complete.input_channel.complete_prior, 1);
    const mixed = wordRequest(effect);
    assert.deepEqual(mixed.word_config, complete.word_config);
    assert.equal(mixed.nbest, 200);
    assert.equal(mixed.input_channel.complete_prior, 0.5);
    assert.deepEqual(mixed.input_events, complete.input_events);
});

test('EOW offers three words plus More, with no idle settings or empty Undo', () => {
    const {state,send,predict,labels,enter,space,open} = session();
    assert.deepEqual(labels(), ['i','the','a','More']);
    const before = state();
    assert.deepEqual(before.eow.more_preview, ['and','it','to','you']);
    assert.deepEqual(before.valid_word_indices,[0,1,2,CLOCK_IDS.command]);
    assert.deepEqual(send('idle').snapshot,before);
    assert.deepEqual(open().effects,[]);
    assert.deepEqual(labels(),before.eow.more_preview);
    assert.deepEqual(state().eow.more_preview,[]);
    assert.deepEqual(state().letters.clocks.filter(c => c.active).map(c => c.label), ['Go back','Settings']);
    assert.deepEqual(space(1).effects,[]);
    assert.deepEqual(labels(), ['i','the','a','More']);
    assert.deepEqual(state().eow.more_preview,before.eow.more_preview);
    open();
    assert.equal(enter(2).snapshot.typed,'to ');
    assert.deepEqual(state().eow.more_preview,[]);
    predict(['see','the','my','the','our','his']);
    assert.deepEqual(state().eow.more_preview,['our','his']);
    assert.equal(state().delay_model.n_samples,1);
    open();
    assert.deepEqual(labels(),['our','his']);
    assert.equal(state().undo_hint.text,'to');
    assert.equal(state().letters.clocks[0].label,'Undo “to”');
    assert.equal(space(0).snapshot.typed,'');
    assert.equal(state().delay_model.n_samples,0);
    predict([]);
    assert.deepEqual(labels(),['to','More']);
    assert.equal(state().restore_id,0);
    assert.equal(state().top_word,'');
    assert.deepEqual(state().eow.more_preview,[]);
    open();
    assert.deepEqual(labels(),[]);
    assert.equal(state().restore_id,undefined);
    send('speed-change',{group:'words',index:19});
    space(1);
    assert.deepEqual(labels(),['to','More']);
    assert.equal(state().restore_id,0);
});

test('EOW promotes Restore out of More, preserves the displaced prediction and keeps recognition unchanged',()=>{
    const {state,open,space,enter,predict,labels}=session(null,null,'bigram');
    const original=state();
    open();
    enter(2); // "to", the sixth prediction.
    predict(['get','be']);
    open();
    const removed=space(0);
    assert.equal(removed.effects.length,1);
    assert.equal(removed.effects[0].left,'');
    predict(next);
    assert.deepEqual(labels(),['i','the','to','More']);
    assert.equal(state().restore_id,2);
    assert.deepEqual(state().cscores,original.cscores);
    assert.deepEqual(state().eow.more_preview,['a','and','it','you']);
    open();
    assert.equal(state().restore_id,undefined);
    assert.deepEqual(labels(),['a','and','it','you']);
    space(1);
    assert.equal(state().restore_id,2);
    const restored=enter(2);
    assert.equal(restored.snapshot.typed,'to ');
    assert.equal(restored.effects.length,1);
    assert.equal(restored.effects[0].left,'to ');
    predict(next);
    assert.equal(state().restore_id,undefined);
});

test('More and End of word run both rows at word speed, then immediately restore letter speed', () => {
    const {state,send,open,enter,space,predict,complete} = session();
    const checkMenu = () => {
        const {letters, words, eow} = state();
        assert.equal(eow.view, 'menu');
        assert.equal(letters.period, 3.64);
        assert.equal(letters.num_divs_time, 91);
        assert.equal(letters.period, words.period);
        assert.equal(letters.num_divs_time, words.num_divs_time);
        for (const group of ['letters','words']) {
            const {snapshot} = send('frame', {group, ticks:91});
            assert.deepEqual(snapshot[group].phases, group === 'letters' ? letters.phases : words.phases);
        }
    };
    open();
    checkMenu();
    assert.equal(space(1).snapshot.letters.period, 4.92);
    space(19);
    predict(['that','the','too']);
    open();
    assert.equal(state().eow.view, 'waiting');
    complete(['a','b','c']);
    checkMenu();
    assert.equal(space(3).snapshot.letters.period, 4.92);
    assert.equal(state().last_selection.command, 'spell-again');
    predict(next);
    open();
    checkMenu();
    assert.equal(enter(0).snapshot.letters.period, 4.92);
    assert.equal(state().letters.clocks.length, 27);
});

test('Changing speeds on an EOW menu retimes both rows only for the word control', () => {
    const {state,send,open,space} = session();
    open();
    for (const group of ['letters','words']) send('frame', {group, ticks:17});
    const before = state();
    send('speed-change', {group:'letters', index:5});
    send('speed-change', {group:'letters', index:10});
    for (const group of ['letters','words']) assert.deepEqual(state()[group], before[group]);
    send('speed-change', {group:'words', index:2});
    for (const group of ['letters','words']) {
        const row = state()[group];
        assert.equal(row.period, 4.92);
        const active = row.clocks.filter(c => c.active);
        assert.equal(active[0].phase, Math.round(17 * 123 / 91));
        assert.equal(new Set(active.map(c => c.phase)).size, active.length);
    }
    space(1);
    assert.equal(state().last_selection.command, 'back');
    assert.equal(state().letters.period, 2.24);
    assert.equal(state().words.period, 4.92);
});

test('EOW freezes complete words, excludes duplicates, and preserves the spelling on Back and Settings', () => {
    const {state,send,predict,complete,labels,enter,space,open} = session();
    space(19);
    assert.deepEqual(state().eow.more_preview,[]);
    const mixed = () => predict(['that','the','too'],['a','b','c','d','e']);
    complete(['T','b','B','too','x']);
    mixed();
    assert.deepEqual(labels(),['that','a','the','End of word']);
    assert.deepEqual(state().eow.more_preview,[]);
    const original = state();
    open();
    assert.deepEqual(labels(),['b','x','c','t']);
    assert.equal(state().valid_word_indices.at(-1),CLOCK_IDS.literal);
    assert.equal(state().letters.clocks.length,4);
    assert.equal(state().letters.clocks[0].label,'Clear spelling');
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

test('EOW spaces all letters by the previous likelihoods for the upcoming position before replies arrive', () => {
    const {state,send,predict,complete,space,open} = session();
    for (const id of [19,7]) {
        space(id);
        complete([]);
        predict(['this']);
    }
    const saved = state().observations;
    const checkPosition = index => {
        const {letters,cscores} = state();
        const row = saved[index];
        assert.deepEqual(cscores,row);
        const ranked = row.map((_,i)=>i).sort((a,b)=>row[b]-row[a]);
        assert.deepEqual(ranked.map(i=>letters.phases[i]),
            new SpacedArray(letters.num_divs_time).arr.slice(0,ranked.length));
    };
    const checkReply = words => {
        const moving = send('frame',{group:'letters',ticks:5}).snapshot.letters.phases;
        predict(words);
        assert.deepEqual(state().letters.phases,moving);
    };
    open();
    space(3);
    checkPosition(0);
    checkReply(next);
    space(19);
    checkPosition(1);
    complete([]);
    checkReply(['that']);
    open();
    space(1);
    checkPosition(1);
    send('speed-change',{group:'letters',index:5});
    checkPosition(1);
    send('speed-change',{group:'letters',index:2});
    space(7);
    // No saved row remains. Use the local Hybrid model immediately.
    assert.deepEqual(state().cscores,new HybridLetters(unigrams,0).scores(state().observations));
    complete([]);
    checkReply(['this']);
    space(4);
    checkReply(['there']);
    assert.deepEqual(state().cscores,new HybridLetters(unigrams,0).scores(state().observations));
});

for (const weight of [0,0.01]) test(`EOW Spell again combines each prefix and discards misaligned evidence at weight ${weight}`, () => {
    const {state,predict,complete,space,open} = session(null,null,undefined,0,weight);
    // Clock positions differ on each pass. Score an on-target press with
    // the phases actually shown, independently of the saved evidence.
    const raw = id => {
        const {letters:g,delay_model} = state();
        const model = Object.assign(new UserDelayModel(),delay_model);
        const n = g.num_divs_time, noon = Math.floor(n/2);
        return g.phases.map(p=>{
            const logp = model.log_likelihood(((p-g.phases[id]+noon+n)%n-noon)*g.period/n);
            return weight ? Math.log((1-weight)*Math.exp(logp)+weight/g.period) : logp;
        });
    };
    const sum = (a,b) => a.map((v,i)=>v+b[i]);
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
    const t = raw(19);
    close(type(19),[sum(first[0],t)]);
    const h = raw(7);
    close(type(7),[sum(first[0],t),sum(first[1],h)]);
    assert.equal(state().literal_word.text,'th');
    const e = raw(4);
    close(type(4),[t,h,e]);
    assert.equal(state().literal_word.text,'the');
    open();
    space(0);
    assert.equal(state().eow.repeat_length,0);
    predict(next);
    const fresh = type(4);
    open();
    space(3);
    predict(next);
    const newT = raw(19);
    close(type(19),[sum(fresh[0],newT)]);
    // The saved 'e' and the new 't' disagree. Recover the actual second
    // pass as soon as it grows to 'th', and keep it for later presses.
    const newH = raw(7);
    close(type(7),[newT,newH]);
    assert.equal(state().literal_word.text,'th');
    const newE = raw(4);
    close(type(4),[newT,newH,newE]);
    open();
    space(3);
    predict(next);
    assert.equal(state().eow.repeat_length,3);
    const thirdT = raw(19);
    close(type(19),[sum(newT,thirdT)]);
    open();
    space(0);
    predict(next);
    // Undo starts a new shuffle. Only the new press should contribute.
    const afterUndo = raw(19);
    close(type(19),[afterUndo]);
});

test('EOW can commit a prediction before finishing a repeat and clears the saved evidence', () => {
    const {state,predict,complete,enter,space,open} = session();
    for (const id of [19,7]) {
        space(id);
        complete([]);
        predict(['this','that','the']);
    }
    open();
    space(3);
    predict(next);
    const [effect] = space(19).effects;
    assert.equal(effect.distribs.length,1);
    predict(['there','that','the']);
    enter(0);
    assert.equal(state().typed,'there ');
    assert.equal(state().eow.repeat_length,0);
    assert.equal(state().delay_model.n_samples,1);
});
