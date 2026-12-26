// One simulated person types sentences on one keyboard
import {Person} from './person.mjs';
import {Guesses} from './guesses.mjs';
import {QuickClick, UnresolvedWordError} from './quickclick.mjs';
import {LongPress} from './longpress.mjs';
import {Nomon} from './nomon.mjs';
import {RowCol} from './rowcol.mjs';

export const KINDS = {quickclick: QuickClick, longpress: LongPress, nomon: Nomon, rowcol: RowCol};
const known = new Map(); // guesses for a word in a sentence, which every keyboard asks for

function guessesFor(sentence, at, source) {
    const key = `${sentence.id} ${at} ${source}`;
    if (!known.has(key)) known.set(key, new Guesses(source === 'list' ? [] : sentence.next[at]));
    return known.get(key);
}

// kind and settings: the keyboard. person: see person.mjs. guesses: 'list' for the word list, or 'model'.
export function trial({kind, settings, person, sentences, guesses = 'model', seed = 1}) {
    const keyboard = new KINDS[kind]({...settings, seed}), who = new Person({...person, seed}), tally = {presses: 0, letters: 0, wrong: 0};
    let now = 0, chars = 0, words = 0, stuck = 0;
    const log = console.log;
    console.log = () => {}; // Nomon's engine prints every press
    try {
        let isStarted = false;
        for (const sentence of sentences) for (const [at, word] of sentence.text.split(' ').entries()) {
            keyboard.expect(guessesFor(sentence, at, guesses), now);
            if (!isStarted) keyboard.start(now);
            isStarted = true;
            try {
                now = keyboard.type(word, now, who, tally);
            } catch (error) {
                if (!(error instanceof UnresolvedWordError)) throw error;
                stuck++;
                return {stuck: true, wpm: 0, wrong: 1, presses: Infinity, word};
            }
            chars += word.length + 1;
            words++;
        }
    } finally {
        console.log = log;
    }
    return {wpm: chars / 5 / (now / 60), wrong: tally.wrong / words, presses: tally.presses / chars, perWord: tally.presses / words};
}
