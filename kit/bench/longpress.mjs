// The keyboard in prototypes/keyboard: letters and four words, with two switches or a long press
import {period_li} from '../../js/oneclick/engine/config.mjs';
import {unigrams} from '../../js/oneclick/engine/hybrid-words.mjs';
import {WordGuesser, alphabet} from '../words.mjs';
import {Typer, UNDO} from '../typer.mjs';
import {UnresolvedWordError} from './quickclick.mjs';

const TRIES = 3; // spellings of a word in all, as in the lab's simulator
let guesser; // one for all, since making it takes a second

export class LongPress {
    constructor({order = 'soonest', switches = 'hold', letters, words = Math.min(20, letters + 3), count = 4, seed = 0, ...more}) {
        this.isHold = switches === 'hold';
        this.typer = new Typer(guesser ??= new WordGuesser(unigrams), {order, seed, words: count, parked: this.isHold, ...letters === undefined ? {} : {period: period_li[letters], wordPeriod: period_li[words]}, ...more});
        // Every spelling starts from the same guesses, which the page asks for again
        this.typer.onWord = () => this.typer.expect(this.guesses?.next ?? [], this.typer.placedAt);
    }

    start(now) { this.typer.start(now); }

    expect(guesses) {
        this.before = this.guesses;
        this.guesses = guesses;
        if (this.typer.presses) this.typer.expect(guesses.next, this.typer.placedAt);
    }

    pressWord(at, now, person) {
        const {typer} = this;
        if (this.isHold) {
            const down = now + person.looking();
            typer.startWords(down);
            // They see where the hand starts, so letting go at the first noon needs no more time to find the clock
            const noon = typer.choices[at].noon, up = Math.max(down + 0.36, noon + person.off());
            typer.pressWord(up);
            return up;
        }
        const {noon} = typer.choices[at], turn = typer.wordTurn;
        const up = person.press(now, from => noon + Math.max(0, Math.ceil((from - noon) / turn)) * turn);
        typer.pressWord(up);
        return up;
    }

    // Types the last word once more after deleting it by mistake
    again(now, person, tally) {
        const {guesses} = this;
        this.expect(this.before);
        now = this.type(this.last, now, person, tally);
        this.expect(guesses);
        return now;
    }

    type(word, now, person, tally) {
        now = this.spell(word, now, person, tally);
        this.last = word;
        return now;
    }

    spell(word, now, person, tally) {
        const {typer} = this;
        let spelled = 0;
        for (let extra = 0, turns = 0; ; turns++) { // extra: wrong words still to take back
            if (turns > 300) throw new UnresolvedWordError(word);
            const choices = typer.choices, undo = choices.findIndex(({kind}) => kind === UNDO), at = choices.findIndex(({text, kind}) => kind !== UNDO && text === word);
            const n = typer.presses.length, again = spelled < TRIES, length = typer.written.length;
            if (extra || at >= 0 || n >= word.length) {
                const want = extra ? undo : at >= 0 ? at : again ? undo : 0;
                now = this.pressWord(want, now, person);
                tally.presses++;
                const grew = typer.written.length - length;
                if (extra) extra -= grew === -1 ? 1 : -grew;
                else if (grew === 1) {
                    if (typer.written.at(-1) === word) return now;
                    if (!again) {
                        tally.wrong++;
                        return now;
                    }
                    extra = 1;
                } else if (grew === -1) now = this.again(now, person, tally);
                continue;
            }
            if (!n) spelled++;
            const noon = typer.noon[alphabet.indexOf(word[n])], {period} = typer;
            const time = person.press(now, from => noon + Math.max(0, Math.ceil((from - noon) / period)) * period);
            typer.pressLetter(time);
            now = time + (this.isHold ? person.tap : 0);
            tally.presses++;
            tally.letters++;
        }
    }
}
