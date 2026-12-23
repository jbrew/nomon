import {key_chars} from './keyboard-config.mjs';
import {alphabet, probabilities} from './letter-tables.mjs';

if (alphabet !== key_chars.join('')) throw new Error('Letter model alphabet does not match the keyboard');

export const defaultLetterModel = 'hybrid';

// Normalize the timing evidence before combining rows. A constant added to all
// log likelihoods for a press must have no effect on its phase ranking.
function weights(row) {
    const peak = Math.max(...row);
    const values = row.map(value => Math.exp(value - peak));
    const sum = values.reduce((a, b) => a + b, 0);
    return values.map(value => value / sum);
}

// Space represents the known word boundary. The unknown context characters
// are marginalized over the last one or two presses, never hard-decoded.
export function localLetterScores(observations, model) {
    const result = key_chars.map(() => 0);
    function add(context, weight) {
        const row = probabilities[context];
        for (let i = 0; i < row.length; i++) result[i] += weight * row[i];
    }
    if (!observations.length) {
        add(' ', 1);
    } else {
        const last = weights(observations.at(-1));
        if (model === 'trigram' && observations.length >= 2) {
            const previous = weights(observations.at(-2));
            for (let i = 0; i < previous.length; i++) {
                for (let j = 0; j < last.length; j++) {
                    add(alphabet[i] + alphabet[j], previous[i] * last[j]);
                }
            }
        } else {
            const prefix = model === 'trigram' ? ' ' : '';
            last.forEach((p, i) => add(prefix + alphabet[i], p));
        }
    }
    const total = result.reduce((a, b) => a + b, 0);
    return result.map(p => Math.log(p / total));
}

// Use the spelling revision so changing speed or redrawing never rolls a new
// permutation. Keep the stream independent of any simulated timing noise.
export function shuffleLetterRanks(ranks, seed, revision) {
    // FNV-1a over the session key, then Mulberry32 for the Fisher-Yates draws.
    const key = seed + ':' + revision;
    let state = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) state = Math.imul(state ^ key.charCodeAt(i), 0x01000193);
    function random() {
        state = (state + 0x6d2b79f5) | 0;
        let x = Math.imul(state ^ (state >>> 15), state | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    }
    // Leave rank 1 fixed. Shuffle only within ranks 2–4, 5–8, 9–16 and 17–27.
    for (const [start, end] of [[1, 4], [4, 8], [8, 16], [16, ranks.length]]) {
        for (let i = end - 1; i > start; i--) {
            const j = start + Math.floor(random() * (i - start + 1));
            [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
        }
    }
}
