// The fastest that any keyboard of clocks could go for a person, whatever its layout. A press tells the keyboard one
// moment, blurred by how much the person's presses vary, and each press comes after the time to find a clock.
//
// In nats a second it is the c for which the moments worth pressing at fill the time exactly:
//     switches * mean(exp(-c * looking)) / (c * sd * sqrt(2 * pi * e)) = 1
import {Person} from './person.mjs';
import {Guesses} from './guesses.mjs';

const mean = list => list.reduce((sum, x) => sum + x, 0) / list.length;

// bits a second, with 1 or 2 switches. A short and a long press count as two.
export function limit(person, switches = 1) {
    const who = new Person(person), looking = Array.from({length: 4000}, () => who.looking()), blur = who.sd * Math.sqrt(2 * Math.PI * Math.E);
    let low = 0.001, high = 100;
    for (let i = 0; i < 60; i++) {
        const c = (low + high) / 2;
        if (switches * mean(looking.map(l => Math.exp(-c * l))) / (c * blur) > 1) low = c;
        else high = c;
    }
    return low / Math.LN2;
}

// How many bits the words of some sentences need when a keyboard guesses them this well, and their letters
export function needed(sentences, source = 'model') {
    const bits = [];
    let letters = 0;
    for (const {text, next} of sentences) for (const [at, word] of text.split(' ').entries()) {
        bits.push(-Math.log2(new Guesses(source === 'list' ? [] : next[at]).chance(word)));
        letters += word.length + 1;
    }
    return {bits: bits.reduce((sum, b) => sum + b, 0), letters, words: bits.length};
}

// Words a minute at the limit, five letters to a word
export const fastest = ({bits, letters}, rate) => letters / 5 / (bits / rate / 60);
