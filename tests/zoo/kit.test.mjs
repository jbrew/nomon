import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {unigrams} from '../../js/oneclick/engine/hybrid-words.mjs';
import {WordGuesser, alphabet} from '../../kit/words.mjs';
import {Timing, Lead, orders, inARow, lateness} from '../../kit/timing.mjs';
import {Typer, UNDO} from '../../kit/typer.mjs';
import {Rows} from '../../prototypes/lines/rows.mjs';
import {trial} from '../../kit/bench/trial.mjs';
import {limit, needed, fastest} from '../../kit/bench/limit.mjs';
import {aimed, read, summary, written} from '../../kit/recordings.mjs';
import {capitals, listWords, Rater, Tokens} from '../../kit/smollm2.mjs';
import {Search} from '../../kit/search.mjs';

const guesser = new WordGuesser(unigrams);
const sure = letter => [...alphabet].map(a => a === letter ? 1 : 1e-6);

test('the guesser finds a word from its letters, and longer words that start with them', () => {
    guesser.reset();
    for (const letter of 'leg') guesser.press(sure(letter));
    const {whole, longer} = guesser.guess({whole: 3, longer: 3});
    assert.equal(whole[0].text, 'leg');
    assert.ok(longer.every(w => w.text.startsWith('leg') && w.text.length > 3));
});

test('guesses come likeliest first, and the best few do not depend on how many are asked for', () => {
    guesser.reset();
    guesser.press(sure('t'));
    const few = guesser.guess({any: 4}).any, many = guesser.guess({any: 40}).any;
    assert.deepEqual(few, many.slice(0, 4));
    assert.ok(many.every((w, i) => !i || w.score <= many[i - 1].score));
});

test('the chances of the next letter sum to 1 and leave room for every letter', () => {
    guesser.reset();
    guesser.press(sure('q'));
    const next = guesser.nextLetters();
    assert.ok(Math.abs(next.reduce((a, b) => a + b) - 1) < 1e-9);
    assert.ok(next.every(p => p > 0));
    assert.equal(alphabet[next.indexOf(Math.max(...next))], 'u');
});

test('words expected from the context come first, and an empty list goes back to the usual', () => {
    const g = new WordGuesser(unigrams), usual = g.guess({any: 5}), letters = g.nextLetters();
    g.expect([['coffee', 0.3], ['tea', 0.15], ['notaword', 0.2]]);
    assert.deepEqual(g.guess({any: 2}).any.map(w => w.text), ['coffee', 'tea']);
    assert.ok(Math.abs(g.nextLetters().reduce((a, b) => a + b) - 1) < 1e-9);
    assert.ok(g.nextLetters()[alphabet.indexOf('c')] > 2 * letters[alphabet.indexOf('c')]);
    assert.ok(g.guess({any: 50}).any.some(w => w.text === usual.any[0].text));
    g.expect([]);
    assert.deepEqual(g.guess({any: 5}), usual);
    assert.deepEqual(g.nextLetters(), letters);
});

test('expected words move the clocks at the start of a word, and leave them alone once someone could be reading them', () => {
    const asked = [], typer = new Typer(new WordGuesser(unigrams), {seed: 1, onWord: text => asked.push(text)});
    typer.start(10);
    assert.deepEqual(asked, ['']);
    typer.expect([['zebra', 0.9]], 10.2);
    assert.equal(typer.choices[0].text, 'zebra');
    typer.start(20);
    const noon = [...typer.noon];
    typer.expect([['zebra', 0.9]], 20.8);
    assert.deepEqual(typer.noon, noon);
    typer.write('zebra', 30);
    assert.equal(asked.at(-1), 'zebra ');
});

test('typing on an ordinary keyboard goes anywhere in the text, and its letters count as sure presses', () => {
    const asked = [], typer = new Typer(new WordGuesser(unigrams), {seed: 1, onWord: text => asked.push(text)});
    typer.start(0);
    typer.type('Would you like some cof', 1);
    assert.equal(typer.text, 'Would you like some ');
    assert.equal(typer.choices[0].text, 'coffee');
    assert.deepEqual(asked, ['', 'Would you like some ']);
    typer.type('Would you like some coff', 2);
    assert.equal(asked.length, 2, 'letters of the same word ask nothing');
    typer.expect([['coffin', 0.9]], 2.2);
    assert.equal(typer.choices[0].text, 'coffin', 'the context still counts once letters are typed');
    const {timing, lead} = structuredClone({timing: typer.timing, lead: typer.lead});
    typer.write('coffee', 3);
    assert.deepEqual(structuredClone({timing: typer.timing, lead: typer.lead}), {timing, lead}, 'typed letters say nothing about presses');
    typer.type('Would you', 4);
    assert.equal(typer.text, 'Would ');
    assert.equal(asked.at(-1), 'Would ');
    typer.undo(5);
    typer.undo(6);
    assert.equal(typer.text, '');
    assert.equal(typer.learned.length, 0);
});

test('lateness is counted from the nearest noon', () => {
    assert.ok(Math.abs(lateness(10.1, 5, 5) - 0.1) < 1e-9);
    assert.ok(Math.abs(lateness(9.9, 5, 5) + 0.1) < 1e-9);
});

for (const name of ['spread', 'soonest']) test(`${name} gives every clock a different noon within a turn`, () => {
    guesser.reset();
    const noon = orders[name](guesser.nextLetters(), {period: 4.92, lead: 0.8});
    const turns = noon.map(x => ((x / 4.92) % 1 + 1) % 1).sort((a, b) => a - b);
    assert.equal(noon.length, 27);
    assert.ok(turns.every((x, i) => !i || x - turns[i - 1] > 0.005));
});

test('soonest brings the likeliest clock to noon first, at the lead', () => {
    const noon = orders.soonest([0.1, 0.7, 0.2], {period: 3, lead: 0.8});
    assert.equal(noon.indexOf(Math.min(...noon)), 1);
    assert.equal(noon[1], 0.8);
});

test('clocks in a row are a gap apart, and the others at least a gap away from them', () => {
    for (const gap of [0.1, 0.36, 0.7, 0.8]) {
        const wait = inARow(5, 7, {gap, period: 5}), row = wait.slice(0, 5);
        assert.equal(wait.length, 12);
        for (const [i, a] of row.entries()) for (const [k, b] of wait.entries()) {
            if (i !== k) assert.ok(Math.abs(lateness(a, b, 5)) > gap - 1e-9, `${gap}: ${a} and ${b}`);
        }
    }
    assert.throws(() => inARow(5, 7, {gap: 0.9, period: 5}));
});

test('timing learns how late a person presses', () => {
    const timing = new Timing();
    for (let i = 0; i < 80; i++) timing.learn(0.1 + (i % 2 ? 0.02 : -0.02));
    assert.ok(Math.abs(timing.mean - 0.1) < 0.01 && timing.sd < 0.05);
});

test('the lead rises when clocks come too soon, and falls when they are caught', () => {
    const lead = new Lead(0.8);
    lead.learn(5.7, 0.8, 4.92);
    assert.ok(lead.seconds > 0.85);
    for (let i = 0; i < 20; i++) lead.learn(0.8, 0.8, 4.92);
    assert.ok(lead.seconds < 0.75);
});

for (const parked of [false, true]) test(`types a word, takes it back, and clears a spelling (word clocks ${parked ? 'parked' : 'moving'})`, () => {
    const typer = new Typer(guesser, {parked});
    let time = 100;
    typer.start(time);
    const spell = text => {for (const letter of text) typer.pressLetter(time = typer.noon[alphabet.indexOf(letter)]);};
    const pick = test => {
        if (parked) typer.startWords(time);
        const choice = typer.choices.find(test);
        assert.ok(choice);
        return typer.pressWord(time = choice.noon).choice;
    };
    spell('hel');
    assert.equal(typer.literal, 'hel');
    pick(c => c.text === 'hello');
    assert.equal(typer.text, 'hello ');
    spell('w');
    pick(c => c.kind === UNDO);
    assert.equal(typer.presses.length, 0);
    assert.equal(typer.text, 'hello ');
    pick(c => c.kind === UNDO);
    assert.equal(typer.text, '');
});

for (const parked of [false, true]) for (const lead of [0.3, 0.8, 2.5]) test(`a press that comes too soon is for the first word and never for Undo (word clocks ${parked ? 'parked' : 'moving'}, lead ${lead} s)`, () => {
    const typer = new Typer(guesser, {parked, seed: 1});
    typer.start(0);
    for (const letters of ['', 'h', 'hel']) {
        typer.written = [];
        typer.learned = [];
        typer.lead.seconds = lead;
        typer.write('one', 10);
        typer.lead.seconds = lead;
        typer.place(20);
        for (const letter of letters) typer.pressLetter(typer.noon[alphabet.indexOf(letter)]);
        const start = 500;
        typer.startWords(start);
        assert.equal(typer.choices.at(-1).kind, UNDO);
        const turn = typer.turnOf(typer.choices.at(-1), start);
        assert.ok(turn > 0.08 && turn < 0.5, `Undo's hand starts ${turn} of a turn past noon`);
        for (let after = 0; after <= typer.choices[0].noon - start; after += 0.02) {
            assert.equal(typer.nearest(typer.wordLateness(start + after), typer.wordTiming.mean), 0, `${after} s`);
        }
    }
});

test('taking back a letter leaves everything as it was, and undo clears a spelling before it removes a word', () => {
    const typer = new Typer(guesser, {seed: 1});
    typer.start(0);
    typer.write('one', 10);
    typer.write('two', 20);
    for (const letter of 'he') typer.pressLetter(typer.noon[alphabet.indexOf(letter)]);
    const chances = typer.chances;
    typer.pressLetter(typer.noon[0]);
    typer.unpress(60);
    assert.equal(typer.literal, 'he');
    assert.deepEqual(typer.chances, chances);
    typer.undo(61);
    assert.equal(typer.literal + typer.text, 'one two ');
    typer.undo(62);
    typer.undo(63);
    typer.undo(64);
    assert.equal(typer.text, '');
});

test('the first letter clock waits long enough for a double tap', () => {
    const typer = new Typer(guesser, {wait: 0.95});
    typer.start(10);
    assert.ok(Math.abs(Math.min(...typer.noon) - 10.95) < 1e-9);
});

test('undoing words takes back what their presses taught, one word at a time', () => {
    const typer = new Typer(guesser), knows = () => structuredClone([typer.timing, typer.wordTiming, typer.lead]);
    let time = 100;
    typer.start(time);
    const steps = [knows()];
    for (const word of ['hello', 'there']) {
        for (const letter of word.slice(0, 3)) typer.pressLetter(time = typer.noon[alphabet.indexOf(letter)] + 0.1);
        typer.pressWord(time = typer.choices.find(c => c.text === word).noon + 0.1);
        assert.notDeepEqual(knows(), steps.at(-1));
        steps.push(knows());
    }
    while (steps.length) {
        assert.deepEqual(knows(), steps.pop());
        if (steps.length) typer.pressWord(time = typer.choices.find(c => c.kind === UNDO).noon);
    }
    assert.equal(typer.text, '');
});

test('letters that are not on screen have no clock and are never spelled', () => {
    const typer = new Typer(guesser, {letters: 'catx'});
    typer.start(0);
    assert.equal(typer.noon.filter(x => x !== null).length, 4);
    typer.pressLetter(typer.noon[0]);
    assert.ok('catx'.includes(typer.literal));
});

test('every opening line can be typed: all its words are in the list', () => {
    const known = new Set(guesser.layers.flatMap((layer, depth) => [...layer.end.entries()].filter(([, p]) => p).map(([i]) => guesser.spell(depth, i))));
    for (const {text} of JSON.parse(readFileSync(new URL('../../prototypes/lines/lines.json', import.meta.url)))) {
        assert.deepEqual(text.split(' ').filter(word => !known.has(word)), []);
    }
});

const all = [...alphabet].map(() => true);
const playRow = (rows, timing, letters = rows.letters) => {
    for (const letter of letters) rows.press(rows.noon[alphabet.indexOf(letter)] + 0.03, timing);
    return rows.finish();
};

test('a word is spelled in rows, and no row needs a clock twice', () => {
    const spell = word => {
        const rows = new Rows(), timing = new Timing(), found = [];
        for (let from = 0; from < word.length;) {
            rows.start(word, from, all, 0);
            found.push(rows.letters);
            from += playRow(rows, timing);
        }
        return found;
    };
    assert.deepEqual(spell('happy'), ['hap', 'py']);
    assert.deepEqual(spell('i'), ['i']);
    assert.deepEqual(spell('acknowledged'), ['ackno', 'wledg', 'ed']);
});

test('letters in a row get closer when all are pressed for, and further apart when one is missed', () => {
    const rows = new Rows(), timing = new Timing(), first = rows.gap;
    rows.start('bread', 0, all, 0);
    assert.equal(playRow(rows, timing), 5);
    assert.ok(rows.gap < first && rows.kept[0] === first);
    const closer = rows.gap;
    rows.start('bread', 0, all, 0);
    assert.equal(playRow(rows, timing, 'brad'), 2, 'spelled up to the letter that was missed');
    assert.ok(rows.gap > closer && rows.kept.length === 1);
    rows.start('bread', 0, all, 0);
    assert.equal(playRow(rows, timing, 'bbrreeaadd'), 0, 'hammering spells nothing');
    rows.start('i', 0, all, 0);
    const before = rows.gap;
    playRow(rows, timing);
    assert.equal(rows.gap, before, 'one letter has no gap');
});

const {sentences} = JSON.parse(readFileSync(new URL('../../kit/bench/sentences.json', import.meta.url))), few = sentences.slice(0, 12);
const typed = (settings, person = {}, more = {}) => trial({kind: 'longpress', settings: {order: 'balanced', switches: 2, ...settings}, person, sentences: few, ...more});

test('simulated people are faster with likely letters first', () => {
    const [spread, balanced] = ['spread', 'balanced'].map(order => typed({order}, {sd: 0.06, look: 0.5}));
    assert.ok(balanced.wpm > spread.wpm * 1.05);
    assert.ok(balanced.wrong < 0.05);
});

test('the clocks turn faster for someone precise, and slower for someone who is not', () => {
    const [precise, imprecise] = [{sd: 0.06, look: 0.5}, {sd: 0.25, look: 1.1}].map(person => [typed({ease: 0}, person), typed({letters: 2}, person)]);
    assert.ok(precise[0].wpm > precise[1].wpm * 1.05, 'faster than at one speed for all');
    assert.ok(imprecise[0].wpm > imprecise[1].wpm * 0.95 && imprecise[0].wrong < 0.05);
});

test('the clocks start slow, and speed up as someone presses', () => {
    const typer = new Typer(new WordGuesser(unigrams), {seed: 1});
    typer.start(0);
    const first = typer.period;
    for (let k = 0; k < 40; k++) typer.timing.learn(0.03 + (k % 2 ? 0.12 : -0.12));
    typer.place(0);
    assert.ok(first > 4.5 && typer.period < first * 0.75, `${first} s, then ${typer.period} s`);
});

test('nobody is faster than the limit, with two switches or one', () => {
    for (const [switches, count] of [[2, 2], ['hold', 2]]) for (const person of [{sd: 0.06, look: 0.5}, {sd: 0.12, look: 0.7}]) {
        assert.ok(typed({switches}, person).wpm < fastest(needed(few), limit(person, count)));
    }
});

const lateFor = found => [...alphabet].map(letter => found[letter] ?? 1);

test('a recording says how late each press was for the clock it was meant for', () => {
    const offered = [{text: 'at', kind: 'whole'}, {text: 'an', kind: 'whole'}, {text: '', kind: 'undo'}];
    const lines = [
        {type: 'session', prototype: 'noon'},
        {type: 'noon', action: 'release', period_s: 2, late_s: -0.02},
        {type: 'session', prototype: 'lines'},
        {type: 'letter', wanted: 'b', period_s: 5, late_s: lateFor({b: 0.1})},
        {type: 'letter', wanted: null, period_s: 5, late_s: lateFor({})},
        {type: 'choice', word: 'an', period_s: 4, offered, late_s: [0.9, 0.2, 0.5], chosen: 0},
        {type: 'word', word: 'an', presses: 1},
        {type: 'session', prototype: 'keyboard'},
        {type: 'letter', period_s: 5, late_s: lateFor({a: 0.03})},
        {type: 'letter', period_s: 5, late_s: lateFor({t: 0.04, n: -0.3})},
        {type: 'word', period_s: 4, offered, late_s: [0.05, 0.9, 1], chosen: 0},
    ];
    assert.deepEqual(aimed(read(written(lines))), [
        {prototype: 'noon', kind: 'release', late: -0.02, period: 2},
        {prototype: 'lines', kind: 'letter', late: 0.1, period: 5}, {prototype: 'lines', kind: 'word', late: 0.2, period: 4},
        {prototype: 'keyboard', kind: 'letter', late: 0.03, period: 5}, {prototype: 'keyboard', kind: 'letter', late: 0.04, period: 5},
        {prototype: 'keyboard', kind: 'word', late: 0.05, period: 4},
    ]);
    const undo = {type: 'word', period_s: 4, offered, late_s: [1, 1, 0], chosen: 2};
    assert.equal(aimed([...lines, undo]).length, 3, 'an undone word says nothing about its presses');
    const double = {type: 'double', gap_s: 0.3};
    assert.equal(aimed([...lines, lines[8], double]).length, 3, 'a double tap undoes a word, and its first tap was no letter');
    assert.equal(aimed([...lines, lines[8], lines[9], double]).length, 6, 'or clears the spelling');
    assert.equal(aimed([...lines, lines[8], undo]).length, 6, 'clearing a word leaves the one before it');
});

test('letters typed on an ordinary keyboard are no presses of a switch', () => {
    const late = [...alphabet].map(() => 0.1), letter = {type: 'letter', period_s: 5, late_s: late};
    const chosen = {type: 'word', period_s: 4, offered: [{text: 'cat', kind: 'whole'}], late_s: [0.05], chosen: 0};
    const session = {type: 'session', prototype: 'keyboard'};
    assert.equal(aimed([session, letter, {type: 'typed', letters: 2}, letter, chosen]).length, 2);
    assert.equal(aimed([session, letter, {type: 'typed', letters: 0}, chosen]).length, 1);
});

test('the balanced placement starts with the likeliest, keeps likely clocks apart, and more so for less precise presses', () => {
    guesser.reset();
    const chances = guesser.nextLetters(), ranked = chances.map((_, i) => i).sort((a, b) => chances[b] - chances[a]);
    const gap = sd => {
        const noon = orders.balanced(chances, {period: 4.92, lead: 0.8, sd});
        assert.ok(noon.every(x => x >= 0.8 && x < 0.8 + 4.92));
        const likely = ranked.slice(0, 5).map(i => noon[i]).sort((a, b) => a - b);
        assert.equal(noon[ranked[0]], 0.8);
        return Math.min(...likely.slice(1).map((x, i) => x - likely[i]));
    };
    assert.ok(gap(0.05) > 0.1);
    assert.ok(gap(0.2) > 1.5 * gap(0.05));
});

test('the summary has the middle press, and how near it nine of ten are', () => {
    assert.deepEqual(summary([0.3, 0.1, 0.2, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1, 0.1]), {count: 10, middle: 0.1, within: 0.3 - 0.1});
    assert.throws(() => read('{"a": 1}'));
});

const vocab = Object.fromEntries(['<start>', 'c', 'a', 't', 's', 'Ġ', 'at', 'cat', 'Ġc', 'Ġcat', 'ĠCat', 'Ġa', '.'].map((token, id) => [token, id]));
const tokens = new Tokens({vocab, merges: [['a', 't'], ['Ġ', 'c'], ['Ġc', 'at'], ['c', 'at'], ['Ġ', 'a']]});

test('a language model reads words as its tokens', () => {
    assert.deepEqual(tokens.read('cat cats '), [vocab.cat, vocab['Ġcat'], vocab.s]);
    assert.equal(capitals("i think i'm in, i said"), "I think I'm in, I said");
    assert.equal(capitals(''), '');
});

test('words that begin with the same token share its chance by how common they are, and a capital counts too', () => {
    const list = {words: ['a', 'at', 'cat', 'cats'], common: Float64Array.of(0.6, 0.2, 0.15, 0.05)};
    const logits = Float32Array.from(Object.keys(vocab), token => ({Ġa: Math.log(4), Ġcat: Math.log(3), ĠCat: 0, '.': 9})[token] ?? -50);
    const chances = new Rater(tokens, list, 'Ġ').rate(logits);
    [0.5, 0, 0.40625, 0.09375].forEach((chance, i) => assert.ok(Math.abs(chances[i] - chance) < 1e-6, `${list.words[i]} ${chances[i]}`));
});

test('the list of words has each word of the trie once', () => {
    const {words, common} = listWords(unigrams);
    assert.equal(new Set(words).size, 100000);
    assert.ok(['a', 'the', "don't", 'zzz'].every(word => words.includes(word)) && common.every(c => c > 0));
});

test('words are searched by presses, as whole words and as beginnings', () => {
    const search = new Search(['a', 'at', 'cat', 'cats']), chances = [0.4, 0.1, 0.3, 0.2];
    const press = letter => [...alphabet].map(a => a === letter ? -1 : a === 'b' ? -2 : -Infinity);
    const all = search.find({chances, events: [], complete: 0.5, most: 3});
    assert.deepEqual(all.predictions.map(({word}) => word), ['a', 'cat', 'cats']);
    const {evidence, predictions: [first, second, ...rest]} = search.find({chances, events: [...'cat'].map(press), complete: 0.5, most: 9});
    assert.deepEqual([first.word, second.word, rest.length, evidence.removed_event_log_scale], ['cat', 'cats', 0, -3]);
    assert.ok(Math.abs(first.probability.log_retained_joint_mass - Math.log(0.3)) < 1e-9 && Math.abs(second.probability.log_retained_joint_mass - Math.log(0.1)) < 1e-9);
    assert.equal(second.complete_input_probability.log_retained_joint_mass, '-inf');
    assert.deepEqual(search.find({chances, events: [...'cat'].map(press), complete: 1, most: 9}).predictions.map(({word}) => word), ['cat']);
    assert.deepEqual(search.find({chances, events: [], complete: 0, most: 9, begin: 'ca'}).predictions.map(({word}) => word), ['cat', 'cats']);
});
