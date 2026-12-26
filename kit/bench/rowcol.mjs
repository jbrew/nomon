// Row and column scanning: a press for the row while it is lit, and one for the item. The rules are update_scan_time's, in
// js/rowcol/rowcol.js.
import * as config from '../../js/rowcol/config.js';
import * as keys from '../../js/rowcol/kconfig.js';
import {UnresolvedWordError} from './quickclick.mjs';

const AGAIN = 0.5; // part of the time to find an item whose row they were watching

export class RowCol {
    // speed and extra: the settings of the two sliders. words: how many are in the first row.
    constructor({speed = 1, extra = 1, words = 3}) {
        Object.assign(this, {wait: config.scan_delay_li[speed], extra: config.extra_delay_li[extra], count: words, typed: ['']});
        this.rows = keys.textLayout(words).map(row => row.filter(item => item !== ''));
    }

    start() {}

    expect(guesses) {
        this.guesses = guesses;
        this.typed = [''];
        this.offer();
    }

    offer() { this.words = this.guesses.after(this.typed.at(-1)).words.slice(0, this.count).map(([word]) => word); }

    // A press while a step of the scan is lit, as near its middle as they can. Returns the step it falls in, and the time.
    // steps: how many, which come around again. first: the step that stays lit for longer.
    press(want, steps, now, person, part, most = Infinity) {
        const turn = steps * this.wait + this.extra, from = step => step ? step * this.wait + this.extra : 0, lasts = this.wait + (want ? 0 : this.extra);
        const ready = now + person.looking(part);
        for (let round = 0; ; round++) {
            const lit = now + round * turn + from(want), aim = Math.max(lit + lasts / 2, ready);
            if (aim > lit + lasts - Math.min(person.sd, lasts / 4) || person.random.uniform() < person.lapses) {
                if (round + 1 >= most) return [null, now + most * turn];
                continue;
            }
            const time = Math.max(now + 0.02, aim + person.off() - person.late), into = (time - now) % turn;
            return [into < this.wait + this.extra ? 0 : Math.min(steps - 1, Math.floor((into - this.extra) / this.wait)), time];
        }
    }

    choose(want, now, person, tally) {
        const board = [this.words, ...this.rows.slice(1)], row = this.words.includes(want) && want.length > 1 ? 0 : board.findIndex((items, i) => i && items.includes(want));
        for (let part = 1; ; part = AGAIN) {
            const [gotRow, at] = this.press(row, board.length, now, person, part);
            tally.presses++;
            now = at;
            if (gotRow !== row) {
                now += config.scan_abort_count * (board[gotRow].length * this.wait + this.extra); // the scan gives up, and goes back to the rows
                continue;
            }
            const [col, time] = this.press(board[row].indexOf(want), board[row].length, now, person, AGAIN, config.scan_abort_count);
            now = time;
            if (col === null) continue;
            tally.presses++;
            return [board[row][col], now, row === 0];
        }
    }

    type(word, now, person, tally) {
        for (let turns = 0; turns < 400; turns++) {
            const typed = this.typed.at(-1), want = !word.startsWith(typed) ? keys.mybad_char : this.words.includes(word) && word.length > 1 ? word : typed === word ? ' ' : word[typed.length];
            const [got, time, isWord] = this.choose(want, now, person, tally);
            now = time;
            if (isWord || got === ' ') {
                if ((isWord ? got : typed) === word) return now;
                this.typed.push(`${isWord ? got : typed} `);
            } else if (got === keys.mybad_char) {
                if (this.typed.length > 1) this.typed.pop();
            } else if (got === keys.back_char) this.typed.push(typed.slice(0, -1));
            else if (got === keys.clear_char) this.typed.push('');
            else this.typed.push(typed + got);
            this.offer();
        }
        throw new UnresolvedWordError(word);
    }
}
