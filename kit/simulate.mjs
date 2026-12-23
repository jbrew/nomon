// Compares ways of placing the letter clocks, and one switch with two, with simulated typists. Run: node kit/simulate.mjs
//
// A typist presses once per letter and chooses the word as soon as it is one of four on offer. After each press they
// need a moment to find the next clock, then press at its next noon, a little early or late. No word is retried.
import {unigrams} from '../js/oneclick/engine/hybrid-words.mjs';
import {WordGuesser, alphabet} from './words.mjs';
import {Timing, Lead, orders, lateness} from './timing.mjs';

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

export function simulate({order, period = 4.92, wordPeriod = 3.64, sd = 0.12, look = 0.7, words = 400, seed = 7, text = null, switches = 2}) {
    // text: [{word, next}], with next what the prediction server expected there
    const random = randomFrom(seed), list = text ?? Array.from({length: words}, () => ({word: drawWord(random), next: []}));
    const timing = new Timing({mean: 0.05, sd}), lead = new Lead();
    // Time to find a clock varies from press to press, and is never under half the usual
    const looking = () => Math.max(look / 2, look * Math.exp(0.3 * random.normal()));
    let time = 0, chars = 0, wrong = 0, presses = 0, letterTime = 0, letters = 0, turn = 0;
    for (const {word, next} of list) {
        guesser.reset();
        guesser.expect(next);
        chars += word.length + 1;
        for (;;) {
            turn++;
            const n = guesser.length, menu = guesser.guess({any: 4}).any.map(w => w.text), at = menu.indexOf(word);
            if (at >= 0 || n === word.length) {
                if (at < 0) wrong++;
                const slots = menu.length + 1, ready = looking(), place = Math.max(at, 0) / slots * wordPeriod;
                // With one switch the word clocks start when the long press does
                let noon = switches === 1 ? ready + Math.max(0.7, lead.seconds) + place
                    : order === 'soonest' ? lead.seconds + place : random.uniform() * wordPeriod;
                while (noon < ready) noon += wordPeriod;
                if (at >= 0 && Math.abs(sd * random.normal()) > wordPeriod / slots / 2) wrong++;
                time += noon;
                presses++;
                break;
            }
            const chances = guesser.nextLetters(), noon = orders[order](chances, {period, lead: lead.seconds, turn, seed});
            const ready = looking(), due = noon[alphabet.indexOf(word[n])];
            let at2 = due;
            while (at2 < ready) at2 += period;
            const pressed = at2 + timing.mean + sd * random.normal();
            lead.learn(pressed, due, period);
            time += pressed;
            letterTime += pressed;
            letters++;
            presses++;
            guesser.press(noon.map(x => timing.fit(lateness(pressed, x, period), period)));
        }
    }
    return {wpm: chars / 5 / (time / 60), wrong: wrong / list.length, letter: letterTime / letters, presses: presses / list.length, lead: lead.seconds};
}

if (import.meta.url === `file://${process.argv[1]}`) {
    console.log('switches  order    turn   sd     look   words/min  wrong  s/letter  presses/word');
    for (const period of [4.92, 3.0]) for (const sd of [0.06, 0.12, 0.2]) for (const look of [0.5, 0.9]) for (const [switches, order] of [[2, 'spread'], [2, 'soonest'], [1, 'soonest']]) {
        const r = simulate({switches, order, period, sd, look});
        console.log(`${switches}         ${order.padEnd(8)} ${period.toFixed(2)}s  ${sd.toFixed(2)}s  ${look}s   ${r.wpm.toFixed(1).padStart(5)}     ${(100 * r.wrong).toFixed(1).padStart(4)}%   ${r.letter.toFixed(2)}      ${r.presses.toFixed(2)}` +
            (order === 'soonest' ? `   lead settled at ${r.lead.toFixed(2)}s` : ''));
    }
}
