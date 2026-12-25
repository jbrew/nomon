// Finds the words that fit the presses, out of a list of words with their chances
import {alphabet} from '../js/oneclick/engine/letter-tables.mjs';

const LEAST = 1e-12; // how well the presses have to fit a word, next to the best letters for them

export class Search {
    constructor(words) {
        this.words = words;
        // In the order of the alphabet, with how many letters each shares with the one before
        this.order = Uint32Array.from(words.keys()).sort((a, b) => words[a] < words[b] ? -1 : 1);
        this.shared = Uint8Array.from(this.order, (i, at) => {
            const word = words[i], before = at ? words[this.order[at - 1]] : '';
            let same = 0;
            while (same < before.length && before[same] === word[same]) same++;
            return same;
        });
        this.starts = new Uint32Array(words.length + 1);
        words.forEach((word, i) => {this.starts[i + 1] = this.starts[i] + word.length;});
        this.letters = Uint8Array.from(words.join(''), letter => alphabet.indexOf(letter));
    }

    // The most likely words, as TextSlinger lists them. events: for each press, how well it fits each letter. complete: the
    // chance that the presses are the whole word, and not its beginning. begin: letters that the word has to start with.
    find({chances, events, complete, most, begin = ''}) {
        const {words, starts, letters} = this, n = events.length;
        const tops = events.map(row => Math.max(...row)), fits = events.map((row, i) => row.map(fit => Math.exp(fit - tops[i])));
        const scores = new Float64Array(words.length), found = [];
        const so = new Float64Array(n + 1).fill(1); // how well the presses fit the first letters of a word, for each number of them
        let known = 0; // how many of these the word before got to
        this.order.forEach((i, at) => {
            known = Math.min(known, this.shared[at]);
            const start = starts[i], length = starts[i + 1] - start;
            for (; known < Math.min(n, length) && so[known] > LEAST; known++) so[known + 1] = so[known] * fits[known][letters[start + known]];
            if (known < n || so[n] <= LEAST || begin && !words[i].startsWith(begin)) return;
            scores[i] = so[n] * chances[i] * (n && length === n ? 1 : 1 - complete);
            if (scores[i]) found.push(i);
        });
        const least = Float64Array.from(found, i => scores[i]).sort().at(-most) ?? 0;
        const first = found.filter(i => scores[i] >= least).sort((a, b) => scores[b] - scores[a]).slice(0, most);
        const mass = chance => ({log_retained_joint_mass: chance ? Math.log(chance) : '-inf'});
        return {
            evidence: {removed_event_log_scale: tops.reduce((sum, top) => sum + top, 0)},
            predictions: first.map(i => {
                const whole = n && words[i].length === n, score = scores[i];
                return {
                    word: words[i], probability: mass(score),
                    complete_input_probability: mass(whole ? score * complete : 0),
                    autocomplete_probability: mass(score * (whole ? 1 - complete : 1)),
                };
            }),
        };
    }
}
