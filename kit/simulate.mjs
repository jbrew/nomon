// Compares ways of placing the letter clocks, and one switch with two, with simulated typists. Run: node kit/simulate.mjs
// With recordings from the Presses page, the typists press as early and late as those people: node kit/simulate.mjs <file> ...
//
// A typist presses once per letter and chooses the word as soon as it is one of four on offer. After each press they
// need a moment to find the next clock, then press at its next noon, a little early or late. With tries, they undo a
// wrong word and spell it again, up to that many times, as in scripts/word-policy.mjs. With 0 they leave it.
import {unigrams} from '../js/oneclick/engine/hybrid-words.mjs';
import {WordGuesser, alphabet} from './words.mjs';
import {Timing, Lead, orders, lateness} from './timing.mjs';
import {aimed, read, summary} from './recordings.mjs';

function randomFrom(seed) {
    const uniform = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    return {uniform, normal: () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform())};
}

const guesser = new WordGuesser(unigrams);
const pool = guesser.layers.flatMap((layer, depth) => depth ? [...layer.end.entries()].filter(([, p]) => p > 3e-6)
    .map(([i, p]) => [guesser.spell(depth, i), p]) : []);
const poolTotal = pool.reduce((sum, [, p]) => sum + p, 0);

function drawWord(random) {
    let r = random.uniform() * poolTotal;
    return (pool.find(([, p]) => (r -= p) <= 0) ?? pool[0])[0];
}

export function simulate({order, period = 4.92, wordPeriod = 3.64, sd = 0.12, look = 0.7, words = 400, seed = 7, text = null, switches = 2, pressed = null, tries = 0}) {
    // text: [{word, next}], with next what the prediction server expected there
    // pressed: how late a person's presses for letters were, to use in place of sd
    const random = randomFrom(seed), list = text ?? Array.from({length: words}, () => ({word: drawWord(random), next: []}));
    const {middle: mean, within} = pressed ? summary(pressed) : {middle: 0.05};
    const isSoon = order !== 'spread', timing = new Timing({mean, sd: pressed ? within / 1.645 : sd}), lead = new Lead(); // nine of ten are within 1.645 sd
    const off = pressed ? () => pressed[Math.floor(random.uniform() * pressed.length)] - mean : () => sd * random.normal();
    // Time to find a clock varies from press to press, and is never under half the usual
    const looking = () => Math.max(look / 2, look * Math.exp(0.3 * random.normal()));
    let time = 0, chars = 0, wrong = 0, presses = 0, letterTime = 0, letters = 0, turn = 0;
    // One press for a word clock, by its place among the slots. Returns whether it was the clock they meant.
    const pressWord = (slot, slots) => {
        const ready = looking(), place = slot / slots * wordPeriod, first = switches === 1 ? Math.max(0.7, lead.seconds) : lead.seconds;
        // With one switch the word clocks start when the long press does
        let noon = switches === 1 ? ready + first + place : isSoon ? first + place : random.uniform() * wordPeriod;
        while (noon < ready) noon += isSoon ? wordPeriod + first : wordPeriod;
        time += noon;
        presses++;
        return Math.abs(off()) <= wordPeriod / slots / 2;
    };
    for (const {word, next} of list) {
        const start = () => {
            guesser.reset();
            guesser.expect(next);
        };
        start();
        chars += word.length + 1;
        for (let spelled = 0, extra = 0, from = presses;;) { // extra: wrong words still to undo
            if (presses - from > 500) throw new Error(`Stuck on ${word}`);
            turn++;
            const n = guesser.length, menu = guesser.guess({any: 4}).any.map(w => w.text), at = menu.indexOf(word), slots = menu.length + 1;
            if (extra) {
                extra += pressWord(menu.length, slots) ? -1 : 1;
                continue;
            }
            if (at >= 0 || n === word.length) {
                const again = spelled < tries;
                if (at < 0 && again) {
                    if (!pressWord(menu.length, slots)) extra++;
                } else if (pressWord(Math.max(at, 0), slots) && at >= 0) break;
                else if (again) extra++;
                else {
                    wrong++;
                    break;
                }
                start();
                continue;
            }
            if (!n) spelled++;
            const chances = guesser.nextLetters(), noon = orders[order](chances, {period, lead: lead.seconds, turn, seed, sd: timing.sd});
            const ready = looking(), due = noon[alphabet.indexOf(word[n])];
            let reached = due;
            while (reached < ready) reached += period;
            const press = reached + timing.mean + off();
            lead.learn(press, due, period);
            time += press;
            letterTime += press;
            letters++;
            presses++;
            guesser.press(noon.map(x => timing.fit(lateness(press, x, period), period)));
        }
    }
    return {wpm: chars / 5 / (time / 60), wrong: wrong / list.length, letter: letterTime / letters, presses: presses / list.length, lead: lead.seconds};
}

const DESIGNS = [[2, 'spread'], [2, 'soonest'], [2, 'balanced'], [1, 'soonest'], [1, 'balanced']], RUNS = 10;

// The average of several runs, because in one run of 400 words the wrong words vary by a percent or two
function average(options) {
    const runs = Array.from({length: RUNS}, (_, i) => simulate({...options, seed: 101 + 17 * i}));
    return Object.fromEntries(Object.keys(runs[0]).map(key => [key, runs.reduce((sum, run) => sum + run[key], 0) / RUNS]));
}

function print({switches, order, period, look, tries, ...typist}, name) {
    const r = average({switches, order, period, look, tries, ...typist});
    console.log(`${switches}         ${order.padEnd(8)} ${period.toFixed(2)}s  ${name}  ${look}s   ${tries}      ${r.wpm.toFixed(1).padStart(5)}     ${(100 * r.wrong).toFixed(1).padStart(4)}%   ${r.letter.toFixed(2)}      ${r.presses.toFixed(2)}` +
        (order !== 'spread' ? `   lead settled at ${r.lead.toFixed(2)}s` : ''));
}

if (import.meta.url === `file://${process.argv[1]}`) {
    const {readFileSync} = await import('node:fs'), files = process.argv.slice(2);
    console.log('switches  order    turn   sd     look   tries  words/min  wrong  s/letter  presses/word');
    for (const file of files) {
        const pressed = aimed(read(readFileSync(file, 'utf8'))).filter(({kind}) => kind === 'letter' || kind === 'press').map(({late}) => late);
        const {count, middle, within} = summary(pressed);
        console.log(`${file}: ${count} presses, middle ${middle.toFixed(2)}s, 9 in 10 within ${within.toFixed(2)}s`);
        for (const look of [0.5, 0.9]) for (const tries of [0, 3]) for (const [switches, order] of DESIGNS) print({switches, order, period: 4.92, look, tries, pressed}, `${(within / 1.645).toFixed(2)}s`);
    }
    if (!files.length) for (const period of [4.92, 3.0]) for (const sd of [0.06, 0.12, 0.2]) for (const look of [0.5, 0.9]) for (const tries of [0, 3]) for (const [switches, order] of DESIGNS) {
        print({switches, order, period, look, tries, sd}, `${sd.toFixed(2)}s`);
    }
}
