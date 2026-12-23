// Guesses words from press timings, in the browser, with the engine's list of 100,000 words and how common each is.
// expect() adds what another model says is likely to come next.
import {alphabet} from '../js/oneclick/engine/letter-tables.mjs';

export {alphabet};

const TRUST = 0.9; // how much of the next word to leave to a model that knows the context

// A max-heap of [score, item]
class Heap {
    items = [];
    push(entry) {
        const a = this.items;
        let i = a.push(entry) - 1;
        while (i) {
            const up = (i - 1) >> 1;
            if (a[up][0] >= a[i][0]) break;
            [a[up], a[i]] = [a[i], a[up]];
            i = up;
        }
    }
    pop() {
        const a = this.items, top = a[0], last = a.pop();
        if (a.length) {
            a[0] = last;
            for (let i = 0; ;) {
                let big = i;
                for (const kid of [2 * i + 1, 2 * i + 2]) if (kid < a.length && a[kid][0] > a[big][0]) big = kid;
                if (big === i) break;
                [a[big], a[i]] = [a[i], a[big]];
                i = big;
            }
        }
        return top;
    }
}

export class WordGuesser {
    // layers: the trie from compileUnigrams, one layer per letter position
    constructor(layers) {
        this.layers = layers.map((layer, depth) => {
            const next = layers[depth + 1], n = layer.mass.length;
            const kids = new Uint32Array(n + 1), end = Float64Array.from(layer.mass);
            if (next) {
                for (let i = 0; i < next.parent.length; i++) {
                    kids[next.parent[i] + 1]++;
                    end[next.parent[i]] -= next.mass[i];
                }
            }
            for (let i = 0; i < n; i++) kids[i + 1] += kids[i];
            // What is left after subtracting longer words is rounding error unless a word ends here
            for (let i = 0; i < n; i++) if (end[i] < layer.mass[i] * 1e-9) end[i] = 0;
            return {...layer, kids, usual: {mass: layer.mass, end}, mass: Float64Array.from(layer.mass), end: Float64Array.from(end)};
        });
        this.reset();
    }

    reset() {
        this.supports = [[1]];
    }

    // What is likely to come next, as [[word, chance], ...], from a model that knows what was written before. The rest of
    // the list shares what is left as usual. An empty list goes back to how common each word is.
    expect(words) {
        const known = words.map(([word, chance]) => [this.path(word), chance]).filter(([path]) => path);
        const rest = 1 - TRUST * known.reduce((sum, [, chance]) => sum + chance, 0);
        for (const {mass, end, usual} of this.layers) for (let i = 0; i < mass.length; i++) {
            mass[i] = rest * usual.mass[i];
            end[i] = rest * usual.end[i];
        }
        for (const [path, chance] of known) {
            path.forEach((i, depth) => {this.layers[depth].mass[i] += TRUST * chance;});
            this.layers[path.length - 1].end[path.at(-1)] += TRUST * chance;
        }
    }

    // Where a word is in each layer, or null if it isn't in the list
    path(word) {
        const path = [];
        for (let depth = 0; depth < word.length; depth++) {
            const {letter} = this.layers[depth] ?? {}, id = alphabet.indexOf(word[depth]);
            if (!letter || id < 0) return null;
            let [i, last] = depth ? [this.layers[depth - 1].kids[path.at(-1)], this.layers[depth - 1].kids[path.at(-1) + 1]] : [0, letter.length];
            while (i < last && letter[i] !== id) i++;
            if (i === last) return null;
            path.push(i);
        }
        return word && this.layers[word.length - 1].usual.end[path.at(-1)] ? path : null;
    }

    get length() { return this.supports.length - 1; }

    // press: how well the press fits each letter of the alphabet
    press(press) {
        const layer = this.layers[this.length], before = this.supports.at(-1);
        this.supports.push(layer ? Float64Array.from(layer.parent, (up, i) => before[up] * press[layer.letter[i]]) : []);
    }

    unpress() {
        if (this.length) this.supports.pop();
    }

    spell(depth, i) {
        let word = '';
        for (; depth >= 0; depth--) {
            word = alphabet[this.layers[depth].letter[i]] + word;
            i = this.layers[depth].parent[i];
        }
        return word;
    }

    // The likeliest words that start with the pressed letters, as {text, score}; whole words have exactly that many letters.
    guess({whole = 0, longer = 0, any = 0}) {
        const n = this.length, support = this.supports[n], here = this.layers[n - 1];
        const heap = new Heap(), found = {whole: [], longer: [], any: []};
        const full = () => found.whole.length >= whole && found.longer.length >= longer && found.any.length >= any;
        const visit = (depth, i, s) => {
            const {mass, end} = this.layers[depth];
            if (end[i]) heap.push([s * end[i], depth, i, s, true]);
            if (mass[i] > end[i]) heap.push([s * (mass[i] - end[i]), depth, i, s, false]);
        };
        if (!n) for (let i = 0; i < this.layers[0].mass.length; i++) visit(0, i, 1);
        else if (here) {
            let peak = 0;
            for (let i = 0; i < support.length; i++) peak = Math.max(peak, support[i] * here.mass[i]);
            for (let i = 0; i < support.length; i++) if (support[i] * here.mass[i] > peak * 1e-7) visit(n - 1, i, support[i]);
        }
        while (heap.items.length && !full()) {
            const [score, depth, i, s, isWord] = heap.pop();
            if (!isWord) {
                for (let kid = this.layers[depth].kids[i]; kid < this.layers[depth].kids[i + 1]; kid++) visit(depth + 1, kid, s);
                continue;
            }
            const kind = depth === n - 1 ? 'whole' : 'longer';
            const limits = {whole, longer};
            if (found[kind].length >= limits[kind] && found.any.length >= any) continue;
            const word = {text: this.spell(depth, i), score, kind};
            if (found[kind].length < limits[kind]) found[kind].push(word);
            if (found.any.length < any) found.any.push(word);
        }
        return found;
    }

    // How likely each letter is to come next, given everything pressed so far
    nextLetters() {
        const layer = this.layers[this.length], support = this.supports.at(-1), votes = new Array(alphabet.length).fill(0);
        let total = 0;
        if (layer) for (let i = 0; i < layer.parent.length; i++) {
            const v = support[layer.parent[i]] * layer.mass[i];
            votes[layer.letter[i]] += v;
            total += v;
        }
        // A little room for every letter, so that names and slips stay possible
        return votes.map(v => 0.98 * (total ? v / total : 1 / votes.length) + 0.02 / votes.length);
    }
}
