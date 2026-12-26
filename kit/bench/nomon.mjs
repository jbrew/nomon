// Nomon's inference engine: every letter and up to 17 words have a clock, and the same one is pressed until it is 99 times
// likelier than the next
import {BroderClocks} from '../../js/nomon/broderclocks.js';
import * as config from '../../js/nomon/config.js';
import * as keys from '../../js/nomon/kconfig.js';
import {alphabet} from '../../js/oneclick/engine/letter-tables.mjs';
import {UnresolvedWordError} from './quickclick.mjs';

const PATIENCE = 300; // presses for one word, before the clocks count as too fast for this person
const SLOTS = keys.n_pred + 1, UNDO = keys.mybad_char, AGAIN = 0.5; // part of the time to find a clock that they were watching

export class Nomon {
    constructor({speed = 5}) {
        this.period = config.period_li[speed];
        this.typed = [''];
        this.now = 0;
        const count = keys.key_chars.length * SLOTS, clock = () => ({text: '', draw_face() {}, draw_hand() {}});
        this.board = {
            clock_centers: Array.from({length: count}, () => [0, 0]), time_rotate: this.period, prev_data: null, in_tutorial: false,
            clockgrid: {clocks: Array.from({length: count}, clock)}, histogram: {update() {}},
            win_diffs: Array.from({length: count}, (_, i) => i % SLOTS === keys.n_pred && [UNDO, keys.back_char].includes(keys.key_chars[(i - keys.n_pred) / SLOTS]) ? config.win_diff_high : config.win_diff_base),
            make_choice: index => {this.chosen = index;},
        };
    }

    start(now) { this.now = now; }

    // The words and letters on offer, with their chances as the keyboard's LanguageModel works them out
    offer() {
        const {words, letters, end} = this.guesses.after(this.typed.at(-1)), prefix = this.typed.at(-1).length, on = [], prior = [];
        this.labels = [];
        const known = keys.main_chars.map((letter, i) => Math.max(letters[alphabet.indexOf(letter)], 0.01)), space = Math.max(end, 0.01);
        const total = known.reduce((a, b) => a + b, 0) + space + 1 / keys.key_chars.length, rest = keys.rem_prob - keys.break_chars.length / keys.key_chars.length - keys.back_prob;
        let admitted = 0;
        const shown = keys.main_chars.map(letter => words.slice(0, 25).filter(([word, chance]) => word[prefix] === letter && chance > keys.prob_thres).slice(0, keys.n_pred)
            .filter(() => admitted++ < keys.num_words)), all = shown.flat().reduce((sum, [, chance]) => sum + chance, 0);
        const add = (index, label, chance) => {on.push(index); prior.push(Math.log(chance)); this.labels[index] = label;};
        keys.key_chars.forEach((key, k) => {
            shown[k]?.forEach(([word, chance], slot) => add(k * SLOTS + slot, word, chance / all * keys.rem_prob));
            const isSpecial = {[UNDO]: keys.undo_prob, [keys.back_char]: keys.back_prob, [keys.clear_char]: keys.back_prob, [keys.tts_char]: keys.tts_prob}[key];
            add(k * SLOTS + keys.n_pred, key, isSpecial ?? (key === ' ' ? space / total * rest : known[k] ? known[k] / total * rest : 1 / keys.key_chars.length));
        });
        return [on, prior];
    }

    expect(guesses) {
        this.guesses = guesses;
        this.typed = [''];
        this.show(false);
    }

    show(isUndo) {
        const [on, prior] = this.offer();
        this.board.words_on = on;
        if (!this.clocks) {
            this.clocks = new BroderClocks(this.board);
            this.clocks.init_follow_up(prior);
            this.clocks.clock_inf.clocks_on = on;
            this.clocks.init_round(false, true, prior);
        } else this.clocks.continue_select([on, [], prior, isUndo, false, false]);
        this.clocks.latest_time = this.now;
    }

    // Presses for one choice until the keyboard takes one. Returns what it took.
    choose(label, person, tally) {
        const index = this.labels.indexOf(label), {clock_inf} = this.clocks;
        this.chosen = null;
        for (let part = 1; this.chosen === null; part = AGAIN) {
            const {clock_util} = clock_inf, step = this.period / clock_util.num_divs_time;
            const first = this.clocks.latest_time + this.period * config.frac_period - clock_util.cur_hours[index] * step;
            const time = person.press(this.now, from => first + Math.ceil((from - first) / this.period) * this.period, part), ticks = Math.floor((time - this.clocks.latest_time) / step);
            for (const on of clock_inf.clocks_on) clock_util.cur_hours[on] = (clock_util.cur_hours[on] + ticks) % clock_util.num_divs_time;
            this.clocks.latest_time += ticks * step;
            this.clocks.select(time);
            this.clocks.latest_time = this.now = time;
            tally.presses++;
            if (tally.presses > this.most) throw new UnresolvedWordError(label);
        }
        return this.labels[this.chosen];
    }

    type(word, now, person, tally) {
        this.now = now;
        this.most = tally.presses + PATIENCE;
        for (;;) {
            const typed = this.typed.at(-1), isRight = word.startsWith(typed);
            const want = !isRight ? UNDO : this.labels.includes(word) && word.length > 1 ? word : typed === word ? ' ' : word[typed.length];
            const got = this.choose(want, person, tally), isWord = got.length > 1;
            if (isWord || got === ' ') {
                if ((isWord ? got : typed) === word) return this.now;
                this.typed.push(`${isWord ? got : typed} `); // a wrong word, to undo
            } else if (got === UNDO) {
                if (this.typed.length > 1) this.typed.pop();
            } else if (got === keys.back_char) this.typed.push(typed.slice(0, -1));
            else if (got === keys.clear_char) this.typed.push('');
            else if (got !== keys.tts_char) this.typed.push(typed + got);
            this.show(got === UNDO);
        }
    }
}
