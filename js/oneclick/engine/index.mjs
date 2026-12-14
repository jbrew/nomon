import * as config from './config.mjs';
import * as keys from './keyboard-config.mjs';
import {UserDelayModel, SpacedArray, logAddExp, argMax} from './math.mjs';

export const CLOCK_IDS = Object.freeze({best: keys.key_chars.length * keys.n_pred,
    literal: keys.key_chars.length * keys.n_pred + keys.n_best,
    undo: keys.key_chars.length * keys.n_pred + keys.n_best + 1,
    // Only exists when the session has commands (see createOneClickEngine).
    command: keys.key_chars.length * keys.n_pred + keys.n_best + 2});
const alphabet = keys.key_chars;
const copy = value => structuredClone(value);

// Preserve the service's original normalization, including flooring absent characters.
function formatCharacters(results) {
    const probabilities = {};
    let normalizer = -Infinity;
    for (const item of results) {
        if (item.token !== ' ') {
            probabilities[item.token] = Math.max(item.logProb, Math.log(0.01));
            normalizer = logAddExp(normalizer, Math.max(item.logProb, Math.log(0.01)));
        }
    }
    return alphabet.map(char => (char in probabilities ? probabilities[char] : Math.log(0.01)) - normalizer);
}
function normalizeWords(options, type) {
    const seen = {}, result = [];
    for (const option of options || []) {
        if (!option || typeof option.text !== 'string') continue;
        const key = option.text.toLowerCase();
        if (seen[key]) continue;
        seen[key] = true;
        result.push({type, text: option.text, logprob: option.logprob || 0});
    }
    return result.sort((a, b) => b.logprob - a.logprob);
}
function createClocks(count, period, time) {
    const divisions = Math.round(period / config.ideal_wait_s);
    const spaced = new SpacedArray(divisions).arr;
    return {period, num_divs_time: divisions, latest_time: time,
        phases: Array.from({length: count}, (_,i) => spaced[i % divisions])};
}
function phaseAngle(group, id) {
    return -config.theta0 + (-Math.PI / 2 + 2 * Math.PI * group.phases[id] / group.num_divs_time);
}

/** A session with explicit input time and no host dependencies. See engine/README.md. */
export function createOneClickEngine({rotateIndex = config.default_rotate_ind,
    wordShortcut = false, useClickOffset = keys.use_click_offset, wordsPerLetter = keys.n_pred, commands = []} = {}) {
    if (!Number.isInteger(rotateIndex) || !config.period_li[rotateIndex]) throw new RangeError('Invalid rotateIndex');
    // How many completions one letter's key may show; the clock IDs keep n_pred slots per letter either way.
    if (!Number.isInteger(wordsPerLetter) || wordsPerLetter < 1 || wordsPerLetter > keys.n_pred) throw new RangeError('Invalid wordsPerLetter');
    // Commands: one more word clock that offers the command, either when the letters typed so far can be its
    // word ({word: 'set', label: 'Settings'}), or after the host reports a rest with an 'idle' event, until the
    // next press ({idle: true, label: 'Settings', name: 'settings'}). Choosing it with Enter types nothing and
    // clears the letters; the host sees last_selection.command (the word, or the name) and acts on it.
    if (!Array.isArray(commands) || commands.some(c => typeof c?.label !== 'string' ||
        (typeof c?.word !== 'string' && c?.idle !== true))) {
        throw new TypeError('commands must be [{word, label}] or [{idle: true, label, name}]');
    }
    commands = commands.map(c => c.idle === true ? {idle: true, label: c.label, name: String(c.name ?? 'idle')}
        : {word: c.word.toLowerCase(), label: c.label, name: c.word.toLowerCase()});
    let initialized = false, ready = false, responseGate = false, wordComplete = false;
    let letters = null, words = null, delay = null, matrix = [];
    let typed = '', history = [], observations = [], prefix = [], best = [];
    let wordsByLetter = {}, bestWords = [], literal = null, topWord = '', valid = [], undoHint = null, command = null;
    let idleOffered = false;
    let scores = [], pressSeq = 0, phasedSeq = -1, lastSelection = null;
    let effects = [], layoutRevision = 0;
    const formattedObservations = () => observations.map(row => ({distrib: row.map((logProb, i) => ({text: alphabet[i], logProb}))}));
    function requestWords() {
        wordComplete = false;
        effects.push({type: 'predict-words', left: typed, distribs: formattedObservations(),
            numBest: keys.num_best_fetch, numPrefix: keys.num_prefix_fetch, config: 'nomon'});
    }
    function placeWords() {
        layoutRevision++;
        const length = observations.length;
        wordsByLetter = {};
        let count = 0;
        for (const option of prefix) {
            if (count >= keys.num_prefix_words) break;
            if (!option.text || option.text.length <= length) continue;
            const letter = option.text.charAt(length).toLowerCase();
            if (!wordsByLetter[letter]) wordsByLetter[letter] = [];
            if (wordsByLetter[letter].length < wordsPerLetter) {wordsByLetter[letter].push(option); count++;}
        }
        bestWords = length > 0 ? best.filter(w => w.text.length === length).slice(0, keys.n_best) : [];
        topWord = bestWords[0]?.text ?? prefix.find(w => w.text.length > length)?.text ?? '';
        literal = length > 0 ? {text: observations.map(row => alphabet[argMax(row)]).join('')} : null;
        valid = [];
        alphabet.forEach((letter, i) => (wordsByLetter[letter] || []).forEach((_, slot) => valid.push(i * keys.n_pred + slot)));
        bestWords.forEach((_, slot) => valid.push(CLOCK_IDS.best + slot));
        if (literal) valid.push(CLOCK_IDS.literal);
        valid.push(CLOCK_IDS.undo);
        command = (length > 0 ? commands.find(c => c.word && (literal?.text === c.word ||
            bestWords.some(w => w.text.toLowerCase() === c.word))) : null) ??
            (idleOffered ? commands.find(c => c.idle) : null) ?? null;
        if (command) valid.push(CLOCK_IDS.command);
        undoHint = null;
        if (length > 0) undoHint = {text: 'to cursor', style: 'italic'};
        else if (history.length) {
            const removed = typed.slice(history[history.length - 1].length).trim().toLowerCase();
            if (removed) undoHint = {text: removed, style: 'bold'};
        }
        valid.forEach((id, i) => {words.phases[id] = Math.floor(i * words.num_divs_time / valid.length);});
    }
    // Reserve a gap on each side of the Words shortcut. Keep the existing
    // circular order and use fractional phases even at fast rotation speeds.
    // The shortcut itself keeps moving through prediction responses.
    function reserveShortcut() {
        const n = letters.num_divs_time;
        const gap = Math.min(0.36 / letters.period, 0.14);
        const phase = letters.shortcut?.phase ?? 0;
        letters.shortcut = {phase, tolerance: gap * letters.period / 2};
        const order = alphabet.map((_, id) => id).sort((a, b) => letters.phases[a] - letters.phases[b]);
        order.forEach((id, rank) => {
            const fraction = gap + rank * (1 - 2 * gap) / (order.length - 1);
            letters.phases[id] = (phase + n * fraction) % n;
        });
    }
    function rephaseLetters() {
        let prior = null;
        const last = observations[observations.length - 1];
        if (pressSeq !== phasedSeq && last?.length === alphabet.length &&
            alphabet.every((_, i) => matrix[i]?.length === alphabet.length)) {
            prior = Array(alphabet.length).fill(-Infinity);
            for (let i = 0; i < alphabet.length; i++) for (let j = 0; j < alphabet.length; j++) {
                prior[j] = logAddExp(prior[j], last[i] + matrix[i][j]);
            }
            scores = prior;
            phasedSeq = pressSeq;
        }
        // Sort from natural order on every call; ties do not inherit the previous ranking.
        const sorted = alphabet.map((_, i) => i).sort((a,b) => scores[b] - scores[a]);
        const spaced = new SpacedArray(letters.num_divs_time).arr;
        sorted.forEach((id, rank) => {letters.phases[id] = spaced[rank % letters.num_divs_time];});
        if (wordShortcut) reserveShortcut();
        if (prior && scores[sorted[0]] - scores[sorted[1]] > config.max_init_diff) {
            scores[sorted[0]] = scores[sorted[1]] + config.max_init_diff;
        }
    }
    function wordLoaded(time) {
        if (!ready) {
            letters = createClocks(alphabet.length, config.period_li[rotateIndex], time);
            words = createClocks(CLOCK_IDS.undo + (commands.length ? 2 : 1), config.period_li[rotateIndex], time);
            delay = new UserDelayModel(); scores = alphabet.map(() => 0); ready = true;
        }
        placeWords(); rephaseLetters();
    }
    function responseCompleted(time) {
        // Original LanguageModel uses a shared first-response gate, not a Promise.all.
        if (responseGate) wordLoaded(time);
        else responseGate = true;
    }
    function wordLabel(id) {
        if (id === CLOCK_IDS.undo) return 'Undo';
        if (id === CLOCK_IDS.command) return command?.label ?? '';
        if (id === CLOCK_IDS.literal) return literal?.text ?? '';
        if (id >= CLOCK_IDS.best) return bestWords[id - CLOCK_IDS.best]?.text ?? '';
        return wordsByLetter[alphabet[Math.floor(id / keys.n_pred)]]?.[id % keys.n_pred]?.text ?? '';
    }
    function snapshot() {
        const describe = (group, letterGroup) => group && ({...group,
            clocks: group.phases.map((phase, id) => ({id, label: letterGroup ? alphabet[id] : wordLabel(id),
                active: letterGroup || valid.includes(id), phase, angle: phaseAngle(group, id)}))});
        return copy({ready, layout_revision: layoutRevision, typed, typed_versions: history, observations, formatted_observations: formattedObservations(),
            words_by_letter: wordsByLetter, best_words: bestWords, literal_word: literal, top_word: topWord,
            valid_word_indices: valid, undo_hint: undoHint, letters: describe(letters, true), words: describe(words, false),
            delay_model: delay && {...delay}, cscores: scores, press_seq: pressSeq, phased_seq: phasedSeq,
            transition_matrix: Array.from(matrix, row => row ?? null), word_response_complete: wordComplete, last_selection: lastSelection, rotate_index: rotateIndex});
    }
    function dispatch(event) {
        effects = [];
        if (['initialize', 'frame', 'space', 'enter', 'character-response', 'prediction-response'].includes(event.type) &&
            !Number.isFinite(event.time)) throw new TypeError(`${event.type} requires a finite time in seconds`);
        if (!initialized && event.type !== 'initialize') throw new Error('Dispatch initialize first');
        switch (event.type) {
            case 'initialize':
                if (initialized) throw new Error('Session already initialized; create a new engine to restart');
                initialized = true;
                effects = alphabet.map((left, index) => ({type: 'predict-characters', index, left}));
                requestWords(); break;
            case 'character-response':
                if (!Number.isInteger(event.index) || event.index < 0 || event.index >= alphabet.length) throw new RangeError('Invalid character index');
                matrix[event.index] = formatCharacters(event.data.results);
                if (alphabet.every((_, i) => matrix[i])) responseCompleted(event.time);
                break;
            case 'prediction-response':
                prefix = normalizeWords(event.data.prefix, 'prefix'); best = normalizeWords(event.data.best, 'best');
                wordComplete = true; responseCompleted(event.time); break;
            case 'frame': {
                if (!['letters', 'words'].includes(event.group)) throw new TypeError('frame.group must be letters or words');
                if (!ready) break;
                const group = event.group === 'letters' ? letters : words;
                group.latest_time = event.time;
                if (group.shortcut) group.shortcut.phase = (group.shortcut.phase + 1) % group.num_divs_time;
                group.phases = group.phases.map(phase => (phase + 1) % group.num_divs_time);
                break;
            }
            case 'space':
                if (!ready) break;
                idleOffered = false;
                pressSeq++;
                observations.push(letters.phases.map(phase => delay.log_likelihood(
                    phase * letters.period / letters.num_divs_time + (event.time - letters.latest_time) - letters.period * config.frac_period)));
                requestWords(); break;
            case 'enter': {
                if (!ready || !valid.length) break;
                let winner = valid[0], distance = Infinity, location = 0;
                const offset = useClickOffset ? delay.get_offset() : 0;
                for (const id of valid) {
                    const value = words.phases[id] * words.period / words.num_divs_time +
                        (event.time - words.latest_time) - words.period * config.frac_period;
                    if (Math.abs(value - offset) < distance) {winner = id; location = value; distance = Math.abs(value - offset);}
                }
                lastSelection = {id: winner, location};
                if (winner === CLOCK_IDS.command) {
                    lastSelection.command = command.name;
                } else if (winner === CLOCK_IDS.undo) {
                    if (!observations.length && history.length) {typed = history.pop(); delay.rollback();}
                } else {
                    const committed = wordLabel(winner);
                    if (!committed) break;
                    history.push(typed); typed += committed + ' '; delay.update(location);
                }
                idleOffered = false;
                observations = []; requestWords(); break;
            }
            case 'speed-change':
                if (!Number.isInteger(event.index) || !config.period_li[event.index]) throw new RangeError('Invalid speed index');
                rotateIndex = event.index;
                // Preserve the existing UI: changing speed only changes letter clocks.
                if (ready) {
                    letters = createClocks(alphabet.length, config.period_li[rotateIndex], letters.latest_time);
                    if (wordShortcut) reserveShortcut();
                }
                break;
            case 'word-clock-reflow': if (ready) placeWords(); break;
            // The host saw a rest: an idle command is offered until the next press.
            case 'idle':
                if (!ready || idleOffered || !commands.some(c => c.idle)) break;
                idleOffered = true; placeWords(); break;
            default: throw new TypeError(`Unknown event: ${event.type}`);
        }
        return {snapshot: snapshot(), effects: copy(effects)};
    }
    return Object.freeze({dispatch, getSnapshot: snapshot});
}
