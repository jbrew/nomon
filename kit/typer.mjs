// One person typing: letter clocks, word clocks, and what has been written. Knows nothing about the screen or the
// switch; the page tells it when presses happen. Times are in seconds, all from the same clock.
import {alphabet} from './words.mjs';
import {Timing, Lead, orders, lateness} from './timing.mjs';

export const UNDO = 'undo';

export class Typer {
    // letters: which of the alphabet are on screen. words: how many guesses are offered. parked: the word clocks
    // stand still until startWords. onWord: called with the text at the start of each word.
    constructor(guesser, {order = 'soonest', period = 4.92, wordPeriod = 3.64, words = 4, parked = false,
        letters = alphabet, seed = Math.floor(Math.random() * 1e6), onWord = null} = {}) {
        Object.assign(this, {guesser, order, period, wordPeriod, count: words, parked, seed, onWord});
        this.shown = [...alphabet].map(letter => letters.includes(letter));
        this.timing = new Timing();
        this.wordTiming = new Timing({mean: 0.03});
        this.lead = new Lead();
        this.written = [];
        this.learned = []; // the timing before each written word
        this.turn = 0;
    }

    start(time) {
        this.guesser.reset();
        this.guesser.expect([]);
        this.presses = [];
        this.place(time);
        this.onWord?.(this.text);
    }

    // What is likely to come next, for the guesses from here on. The clocks move only if nobody can have read them yet.
    expect(words, time) {
        this.guesser.expect(words);
        if (!this.presses.length && time - this.placedAt < 0.5) this.place(time);
    }

    get text() { return this.written.map(word => word + ' ').join(''); }

    // The spelling if every press meant the clock nearest to noon
    get literal() {
        return this.presses.map(({late}) => alphabet[this.nearest(late, this.timing.mean)]).join('');
    }

    nearest(late, mean) {
        let best = -1;
        late.forEach((x, i) => {if (x !== null && (best < 0 || Math.abs(x - mean) < Math.abs(late[best] - mean))) best = i;});
        return best;
    }

    // After every press: new guesses, and new noons for every clock
    place(time) {
        this.turn++;
        this.placedAt = time;
        this.chances = this.guesser.nextLetters().map((p, i) => this.shown[i] ? p : 0);
        const ids = this.chances.flatMap((p, i) => p ? [i] : []);
        const wait = orders[this.order](ids.map(i => this.chances[i]), {period: this.period, lead: this.lead.seconds, turn: this.turn, seed: this.seed});
        this.noon = this.chances.map(() => null);
        ids.forEach((id, k) => {this.noon[id] = time + wait[k];});

        const guesses = this.guesser.guess({any: this.count}).any;
        this.choices = guesses.map(({text, kind}) => ({text, kind}));
        const literal = this.literal;
        if (literal && !guesses.some(w => w.text === literal)) this.choices.push({text: literal, kind: 'literal'});
        if (this.presses.length || this.written.length) this.choices.push({text: this.presses.length ? '' : this.written.at(-1), kind: UNDO});
        this.startWords(time);
        this.running = !this.parked;
    }

    // The word clocks reach noon in order, the likeliest first
    startWords(time) {
        const lead = this.parked ? Math.max(0.7, this.lead.seconds) : this.lead.seconds;
        this.choices.forEach((choice, i) => {choice.noon = time + lead + i / this.choices.length * this.wordPeriod;});
        this.wordsFrom = time;
        this.running = true;
    }

    stopWords() { if (this.parked) this.startWords(0), this.running = false; }

    // How far round a clock's hand is, from 0 at noon to 1. Parked clocks show where their hands start.
    turnOf(clock, time) {
        const period = clock.noon === undefined ? this.period : this.wordPeriod, noon = clock.noon ?? clock;
        const at = clock.noon !== undefined && !this.running ? this.wordsFrom : time, turns = (at - noon) / period;
        return turns - Math.floor(turns);
    }

    pressLetter(time) {
        const late = this.noon.map(noon => noon === null ? null : lateness(time, noon, this.period));
        const fit = late.map(x => x === null ? 0 : this.timing.fit(x, this.period)), peak = Math.max(...fit);
        this.presses.push({time, late, due: this.noon.map(noon => noon === null ? null : noon - this.placedAt), waited: time - this.placedAt});
        this.guesser.press(fit);
        this.place(time);
        return {late, fit: fit.map(x => x / peak)};
    }

    // The word whose clock is nearest to noon. Returns {choice, late} with the choice made.
    pressWord(time) {
        if (!this.choices.length) return null;
        const late = this.choices.map(choice => lateness(time, choice.noon, this.wordPeriod));
        const id = this.nearest(late, this.wordTiming.mean), choice = this.choices[id];
        if (choice.kind !== UNDO) {
            this.write(choice.text, time);
            this.wordTiming.learn(late[id]);
        } else {
            if (!this.presses.length) this.unwrite();
            this.start(time);
        }
        return {choice, late, id};
    }

    // Remove the last word and what its presses taught
    unwrite() {
        this.written.pop();
        for (const [name, before] of Object.entries(this.learned.pop())) Object.assign(this[name], before);
    }

    // Take the word as meant, and learn from the presses that spelled it
    write(word, time) {
        this.learned.push(structuredClone({timing: this.timing, wordTiming: this.wordTiming, lead: this.lead}));
        this.presses.forEach(({late, due, waited}, k) => {
            const id = alphabet.indexOf(word[k]);
            if (id < 0 || late[id] === null || Math.abs(late[id] - this.timing.mean) > 4 * this.timing.sd) return;
            this.timing.learn(late[id]);
            this.lead.learn(waited, due[id], this.period);
        });
        this.written.push(word);
        this.start(time);
    }
}
