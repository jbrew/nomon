// The chance of each word after the words before it, for every keyboard in the benchmark: from the engine's word list, or
// from a language model's answers, which sentences.json has.
import {alphabet} from '../../js/oneclick/engine/letter-tables.mjs';
import {unigrams} from '../../js/oneclick/engine/hybrid-words.mjs';
import {listWords} from '../smollm2.mjs';
import {Search} from '../search.mjs';

const TRUST = 0.9; // as in kit/words.mjs
const {words, common} = listWords(unigrams), all = common.reduce((sum, c) => sum + c, 0), index = new Map(words.map((word, i) => [word, i]));
const usual = common.map(c => c / all);
export const search = new Search(words);

export class Guesses {
    // next: [[word, chance], ...], or nothing to go by how common each word is
    constructor(next = []) {
        const known = next.filter(([word]) => index.has(word)), rest = 1 - TRUST * known.reduce((sum, [, chance]) => sum + chance, 0);
        this.chances = usual.map(c => rest * c);
        for (const [word, chance] of known) this.chances[index.get(word)] += TRUST * chance;
        this.next = next;
        this.exact = new Map();
    }

    chance(word) { return this.chances[index.get(word)] ?? 0; }

    // What can follow letters that are certain: the likeliest longer words with their chances, and the chance of each next
    // letter and of the word's end
    after(prefix) {
        if (!this.exact.has(prefix)) {
            const found = [], letters = new Array(alphabet.length).fill(0);
            let end = 0, total = 0;
            this.chances.forEach((chance, i) => {
                const word = words[i];
                if (!word.startsWith(prefix)) return;
                total += chance;
                if (word === prefix) end += chance;
                else {
                    letters[alphabet.indexOf(word[prefix.length])] += chance;
                    found.push(i);
                }
            });
            const least = Float64Array.from(found, i => this.chances[i]).sort().at(-40) ?? 0;
            this.exact.set(prefix, {
                words: found.filter(i => this.chances[i] >= least).sort((a, b) => this.chances[b] - this.chances[a]).slice(0, 40).map(i => [words[i], this.chances[i] / total]),
                letters: letters.map(chance => total ? chance / total : 0), end: total ? end / total : 0,
            });
        }
        return this.exact.get(prefix);
    }
}
