import {defaultLetterModel, localLetterScores} from './letter-model.mjs';
import {alphabet} from './letter-tables.mjs';

export async function loadUnigrams(model = defaultLetterModel) {
    if (model === 'hybrid') return (await import('./hybrid-words.mjs')).unigrams;
}

// Build a trie in layers. Each node's mass covers every word with that
// prefix. A word ending at the current depth has no next letter to vote for.
export function compileUnigrams(text) {
    const layers = [];
    let previous = '';
    for (const line of text.trim().split('\n')) {
        const [word, cost] = line.split(' ');
        const p = 10 ** (-Number(cost) / 4096);
        if (!(word > previous && p > 0 && p <= 1)) throw new Error('Invalid unigram table');
        let shared = 0;
        while (shared < previous.length && previous[shared] === word[shared]) shared++;
        for (let i = 0; i < word.length; i++) {
            const layer = layers[i] ??= {parent: [], letter: [], mass: [], total: 0};
            if (i >= shared) {
                const id = alphabet.indexOf(word[i]);
                if (id < 0) throw new Error('Invalid unigram character');
                layer.parent.push(i ? layers[i - 1].mass.length - 1 : 0);
                layer.letter.push(id);
                layer.mass.push(0);
            }
            layer.mass[layer.mass.length - 1] += p;
            layer.total += p;
        }
        previous = word;
    }
    return layers.map(layer => ({
        parent: Uint32Array.from(layer.parent), letter: Uint8Array.from(layer.letter),
        mass: Float64Array.from(layer.mass), total: layer.total
    }));
}

function product(a, b) {
    let total = 0;
    for (let i = 0; i < a.length; i++) total += a[i] * b[i];
    return total;
}

// Only Spin considers implicit restarts. All other layouts set restartRate
// to zero, including EOW which handles explicit repeats itself.
export class HybridLetters {
    constructor(layers, restartRate = .05) {
        if (!layers?.length || !(restartRate >= 0 && restartRate < 1)) throw new RangeError('Invalid hybrid model');
        this.layers = layers;
        this.restartRate = restartRate;
        this.reset();
    }

    reset() {
        this.rows = [];
        this.cycles = [];
        this.continuing = 1;
        this.trigram = localLetterScores([], 'trigram').map(Math.exp);
        this.charEvidence = 1;
        this.prefix = [1];
        this.ordinary = this.forecast();
    }

    // Compare the support for all clicks from words that still have a next
    // letter with a sequential trigram estimate. Start with 9:1 word odds.
    forecast() {
        const layer = this.layers[this.rows.length];
        if (!layer) return this.trigram;
        const {parent, letter, mass, total} = layer;
        const votes = this.trigram.map(() => 0);
        let evidence = 0;
        for (let i = 0; i < parent.length; i++) {
            const support = this.prefix[parent[i]] * mass[i];
            votes[letter[i]] += support;
            evidence += support;
        }
        if (!evidence) return this.trigram;
        const weight = 9 * evidence / (9 * evidence + total * this.charEvidence);
        return votes.map((p, i) => weight * (p / evidence) + (1 - weight) * this.trigram[i]);
    }

    advanceCycles(press) {
        const n = this.rows.length;
        // Score each hypothesis against the new press BEFORE incorporating
        // that press into its prediction for the next trip around the word.
        const ordinaryMass = this.continuing * product(this.ordinary, press);
        let total = ordinaryMass;
        for (const cycle of this.cycles) {
            const j = n % cycle.slots.length;
            const before = cycle.slots[j];
            const fit = product(before, press);
            cycle.weight *= fit;
            total += cycle.weight;
            if (fit) cycle.slots[j] = before.map((p, i) => p * press[i] / fit);
        }
        for (const cycle of this.cycles) cycle.weight /= total;
        // Every unfinished first pass could end here. No matching evidence
        // exists for that restart until the next click actually arrives.
        const ordinaryShare = ordinaryMass / total;
        // Retain finite log scores even after many nearly certain repeats.
        this.continuing = Math.max(1e-100, ordinaryShare * (1 - this.restartRate));
        const slots = this.rows.map(obs => obs.press);
        slots.push(press);
        this.cycles.push({slots, weight: ordinaryShare * this.restartRate});
    }

    advance(row) {
        const n = this.rows.length;
        const peak = Math.max(...row);
        const likelihood = row.map(v => Math.exp(v - peak));
        const scale = likelihood.reduce((a, b) => a + b);
        const press = likelihood.map(v => v / scale);
        if (this.restartRate) this.advanceCycles(press);

        const layer = this.layers[n];
        if (layer) {
            const next = new Float64Array(layer.parent.length);
            for (let i = 0; i < next.length; i++) next[i] = this.prefix[layer.parent[i]] * press[layer.letter[i]];
            this.prefix = next;
        }
        this.charEvidence *= product(this.trigram, press);
        this.rows.push({row, press});
        this.trigram = localLetterScores(this.rows.slice(-2).map(obs => obs.row), 'trigram').map(Math.exp);
        this.ordinary = this.forecast();
    }

    scores(observations) {
        // The engine only appends to the current spelling or clears it.
        // A speed change can request the same forecast again.
        if (this.rows.length > observations.length ||
            this.rows.some((obs, i) => obs.row !== observations[i])) this.reset();
        while (this.rows.length < observations.length) this.advance(observations[this.rows.length]);
        const result = this.ordinary.map(p => this.continuing * p);
        for (const {slots, weight} of this.cycles) {
            const forecast = slots[observations.length % slots.length];
            for (let i = 0; i < result.length; i++) result[i] += weight * forecast[i];
        }
        return result.map(Math.log);
    }
}
