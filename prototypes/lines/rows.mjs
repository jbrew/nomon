// The letters of a word reach noon one after another, for presses in a rhythm. When someone presses for all of a row, the
// next one's letters are closer together, and when they miss one, further apart. It ends up near the shortest gap that
// this person can follow.
import {alphabet} from '../../kit/words.mjs';
import {inARow, lateness} from '../../kit/timing.mjs';
import {shuffled} from '../../kit/chance.mjs';

export const PERIOD = 5;
const MOST = 5, FIRST_GAP = 0.7, CLOSER = 0.8, FURTHER = 1.25, WIDEST = 0.8;
const TO_READ = 2.2, TO_GO_ON = 1.4; // seconds before the first letter of a word, and of its later rows

export class Rows {
    gap = FIRST_GAP;
    kept = []; // the gaps of the rows in which every letter was pressed for

    // A row from one letter of the word on. A letter has one clock, so a row ends before one that it already has.
    start(word, from, shown, time) {
        this.letters = '';
        for (const letter of word.slice(from, from + MOST)) {
            if (this.letters.includes(letter)) break;
            this.letters += letter;
        }
        const count = this.letters.length, others = [...alphabet].filter((letter, i) => shown[i] && !this.letters.includes(letter));
        const order = [...this.letters, ...shuffled(others, Math.random)], wait = inARow(count, others.length, {gap: this.gap, period: PERIOD});
        const first = time + (from ? TO_GO_ON : TO_READ);
        this.noon = [...alphabet].map(letter => order.includes(letter) ? first + wait[order.indexOf(letter)] : null);
        this.first = first;
        this.end = first + (count - 1) * this.gap + Math.min(0.4, this.gap / 2 + 0.1);
        this.hits = new Set();
        this.presses = [];
    }

    // Returns which clock the press was for
    press(time, timing) {
        this.presses.push(time - this.first);
        const late = this.noon.map(noon => noon === null ? null : lateness(time, noon, PERIOD));
        const off = i => late[i] === null ? Infinity : Math.abs(late[i] - timing.mean);
        const id = late.reduce((best, _, i) => off(i) < off(best) ? i : best, 0);
        if (this.letters.includes(alphabet[id])) {
            this.hits.add(alphabet[id]);
            timing.learn(late[id]);
        }
        return id;
    }

    // Returns how many letters were spelled, which is up to the first one missed
    finish() {
        const count = this.letters.length, missed = [...this.letters].findIndex(letter => !this.hits.has(letter));
        // Hammering the switch would catch every letter of a fast row
        const isHammered = this.presses.length > count + 1, isKept = missed < 0 && !isHammered;
        if (count > 1) {
            if (isKept) this.kept.push(this.gap);
            this.gap = Math.min(WIDEST, this.gap * (isKept ? CLOSER : FURTHER));
        }
        return isHammered ? 0 : missed < 0 ? count : missed;
    }
}
