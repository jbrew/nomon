import {key_chars} from './keyboard-config.mjs';
import {alphabet, probabilities} from './letter-tables.mjs';

if (alphabet !== key_chars.join('')) throw new Error('Letter model alphabet does not match the keyboard');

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
