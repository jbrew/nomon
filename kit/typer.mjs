// One person typing: letter clocks, word clocks, and what has been written. Knows nothing about the screen or the
// switch; the page tells it when presses happen. Times are in seconds, all from the same clock.
import {alphabet} from './words.mjs';
import {Timing, Lead, orders, lateness, worthOf} from './timing.mjs';

export const UNDO = 'undo';

// How fast the clocks turn for each person, found with kit/bench
const PACE = 3; // a turn of the letter clocks, in waits of the average length at which presses say the most
const GAP = 5.5; // from one word clock's noon to the next, in standard deviations of their presses
const STEPS = 10; // steps of speed that make a turn e times shorter, as in QuickClick
const HIT = 3; // standard deviations of a person's presses from their usual lateness
const NEW = 0.6, SETTLED = 15; // how much slower the clocks turn at first, and the letters after which a third of that is left

export class Typer {
    // letters: which of the alphabet are on screen. words: how many guesses are offered. parked: the word clocks
    // stand still until startWords. onWord: called with the text at the start of each word. wait: the least time from a
    // press to the first letter clock's noon. speed: steps faster than suits their timing so far, or slower below 0.
    // period and wordPeriod: seconds for a turn, to leave their timing out of it.
    constructor(guesser, {order = 'soonest', speed = 0, period = null, wordPeriod = null, words = 4, parked = false, ease = NEW,
        letters = alphabet, seed = Math.floor(Math.random() * 1e6), onWord = null, wait = 0} = {}) {
        Object.assign(this, {guesser, order, speed, ease, period, isFixed: period !== null, wordPeriod, count: words, parked, seed, onWord, wait});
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
        if (this.presses.every(({typed}) => typed) && time - this.placedAt < 0.5) this.place(time);
    }

    get text() { return this.written.map(word => word + ' ').join(''); }

    // The spelling if every press meant the clock nearest to noon
    get literal() {
        return this.presses.map(({late}) => alphabet[this.nearest(late, this.timing.mean)]).join('');
    }

    // Whether a press was near the noon of a letter's clock
    hit(press, letter) { return Math.abs(this.presses[press].late[alphabet.indexOf(letter)] - this.timing.mean) < HIT * this.timing.sd; }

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
        if (!this.isFixed) this.period = PACE * this.pace * worthOf(this.timing.sd, this.lead.seconds) / Math.LN2;
        const ids = this.chances.flatMap((p, i) => p ? [i] : []);
        const wait = orders[this.order](ids.map(i => this.chances[i]), {period: this.period, lead: Math.max(this.wait, this.lead.seconds), sd: this.timing.sd, turn: this.turn, seed: this.seed});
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

    // The word clocks reach noon in order, the likeliest first and Undo last
    startWords(time) {
        this.wordLead = this.parked ? Math.max(0.7, this.lead.seconds) : this.lead.seconds;
        this.choices.forEach((choice, i) => {choice.noon = time + this.wordLead + i * this.wordGap;});
        this.wordsFrom = time;
        this.running = true;
    }

    stopWords() { if (this.parked) this.startWords(0), this.running = false; }

    // How long a turn is, beside the one that suits their timing
    get pace() { return Math.exp(-this.speed / STEPS) * (1 + this.ease * Math.exp(-this.timing.count / SETTLED)); }

    get wordGap() { return this.wordPeriod ? this.wordPeriod / this.choices.length : GAP * this.pace * this.wordTiming.sd; }

    // The time a word clock takes to go round. It has room for the lead, so Undo's hand starts well past noon.
    get wordTurn() { return this.choices.length * this.wordGap + this.wordLead; }

    // How far each word clock is from noon. None counts before its first noon, so a press that comes too soon is for the
    // first word and never for Undo.
    wordLateness(time) { return this.choices.map(({noon}) => time < noon ? time - noon : lateness(time, noon, this.wordTurn)); }

    // How far round a clock's hand is, from 0 at noon to 1. Parked clocks show where their hands start.
    turnOf(clock, time) {
        const period = clock.noon === undefined ? this.period : this.wordTurn, noon = clock.noon ?? clock;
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
        const late = this.wordLateness(time), id = this.nearest(late, this.wordTiming.mean), choice = this.choices[id];
        if (choice.kind === UNDO) this.undo(time);
        else {
            this.write(choice.text, time);
            this.learnWord(late[id]);
        }
        return {choice, late, id};
    }

    // A press far from noon came too soon, and says nothing about how late this person presses
    learnWord(late) { if (Math.abs(late) < 0.3) this.wordTiming.learn(late); }

    // Clear the spelling, or remove the last word if there is none
    undo(time) {
        if (!this.presses.length && this.written.length) this.unwrite();
        this.start(time);
    }

    // Take back the last letter press
    unpress(time) {
        this.presses.pop();
        this.guesser.unpress();
        this.place(time);
    }

    // Remove the last word and what its presses taught
    unwrite() {
        this.written.pop();
        for (const [name, before] of Object.entries(this.learned.pop())) Object.assign(this[name], before);
    }

    // Take a text from an ordinary keyboard. The letters of a word that no space follows count as presses that can't be mistaken.
    type(text, time) {
        const words = text.split(/\s+/).filter(Boolean), spelled = /\S$/.test(text) ? words.pop().toLowerCase() : '';
        const changed = words.findIndex((word, i) => word !== this.written[i]), same = changed < 0 ? words.length : changed;
        const isElsewhere = same < words.length || same < this.written.length;
        this.written = words;
        this.learned = [...this.learned.slice(0, same), ...words.slice(same).map(() => this.known())];
        if (isElsewhere) this.start(time);
        this.guesser.reset();
        this.presses = [...spelled].filter(letter => alphabet.includes(letter)).map(letter => {
            this.guesser.press([...alphabet].map(other => other === letter ? 1 : 1e-6));
            return {typed: true, late: [...alphabet].map(other => other === letter ? this.timing.mean : null)};
        });
        this.place(time);
    }

    // What presses have taught so far
    known() { return structuredClone({timing: this.timing, wordTiming: this.wordTiming, lead: this.lead}); }

    // Take the word as meant, and learn from the presses that spelled it
    write(word, time) {
        this.learned.push(this.known());
        this.presses.forEach(({typed, late, due, waited}, k) => {
            const id = alphabet.indexOf(word[k]);
            if (typed || id < 0 || late[id] === null || Math.abs(late[id] - this.timing.mean) > 4 * this.timing.sd) return;
            this.timing.learn(late[id]);
            this.lead.learn(waited, due[id], this.period);
        });
        this.written.push(word);
        this.start(time);
    }
}
