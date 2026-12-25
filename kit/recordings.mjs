// Reads recordings of presses, from this browser (record.mjs) or from files that people downloaded from theirs.
// The format is in kit/README.md.
import {alphabet} from './words.mjs';

// A recording as a file, one line of JSON for each
export const written = lines => lines.map(line => JSON.stringify(line) + '\n').join('');

export function read(text) {
    const lines = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
    if (lines[0]?.type === undefined) throw new Error('Not a recording');
    return lines;
}

// The presses whose clock is known, as {prototype, kind, late, period}. kind is 'letter', 'word', or, in Noon, 'press' or
// 'release'. In Noon and Opening lines the page asks for a clock. In the keyboard, the word someone chooses says what the
// presses before it were for, unless they undo it. Hop, and letters in a row, don't say which clock a press was for.
export function aimed(lines) {
    const out = [];
    let prototype, letters = [], words = []; // words: where in out each word of the keyboard begins
    const add = (kind, late, period) => {if (late !== null && late !== undefined) out.push({prototype, kind, late, period});};
    for (const line of lines) {
        const {type, period_s: period, late_s: late} = line;
        if (type === 'session') {
            prototype = line.prototype;
            letters = [];
            words = [];
        } else if (type === 'noon') add(line.action, late, period);
        else if (type === 'letter') {
            if ('wanted' in line) add('letter', late[alphabet.indexOf(line.wanted)], period);
            else letters.push(line);
        } else if (type === 'typed') {
            letters = new Array(line.letters).fill(null);
            words = [];
        } else if (type === 'double') {
            // The first tap was recorded as a letter
            letters.pop();
            if (!letters.length && words.length) out.length = words.pop();
            letters = [];
        } else if (type === 'choice') add('word', late[line.offered.findIndex(({text, kind}) => text === line.word && kind !== 'undo')], period);
        else if (type === 'word' && line.offered) {
            const {text, kind} = line.offered[line.chosen];
            if (kind !== 'undo') {
                words.push(out.length);
                letters.forEach((letter, i) => {if (letter) add('letter', letter.late_s[alphabet.indexOf(text[i])], letter.period_s);});
                add('word', late[line.chosen], period);
            } else if (!letters.length && words.length) out.length = words.pop();
            letters = [];
        }
    }
    return out;
}

const at = (sorted, part) => sorted[Math.min(sorted.length - 1, Math.floor(part * sorted.length))];

// middle is the median. Nine of ten presses are within `within` of it. Both are in seconds.
export function summary(late) {
    const middle = at([...late].sort((a, b) => a - b), 0.5);
    return {count: late.length, middle, within: at(late.map(x => Math.abs(x - middle)).sort((a, b) => a - b), 0.9)};
}
