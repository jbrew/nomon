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

// Leave distinct Enter phases for the literal, Undo and idle Settings even at the fastest speed.
const maxLikelyCount = Math.round(Math.min(...config.period_li) / config.ideal_wait_s) - 3;
export function isLikelyCount(count) {
    return Number.isInteger(count) && count >= 1 && count <= maxLikelyCount;
}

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
// Rank across both pools before applying the display limit. Clock IDs are ranks,
// so any number of the displayed completions can share a next letter.
export function rankWords(data, length, limit) {
    const candidates = [
        ...(data.prefix ?? []).filter(w => typeof w?.text === 'string' && w.text.length > length),
        ...(data.best ?? []).filter(w => length && typeof w?.text === 'string' && w.text.length === length)
    ];
    candidates.sort((a, b) => (b.logprob ?? 0) - (a.logprob ?? 0) || (a.rank ?? 0) - (b.rank ?? 0));
    const seen = new Set(), result = [];
    for (const {text, logprob} of candidates) {
        const key = text.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push({text, logprob: logprob ?? 0, type: text.length === length ? 'best' : 'prefix',
            clock_id: result.length});
        if (result.length === limit) break;
    }
    return result;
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
export function createOneClickEngine({rotateIndex = config.default_rotate_ind, wordRotateIndex,
    useClickOffset = keys.use_click_offset, wordsPerLetter = keys.n_pred, top5 = false, top6 = false,
    likelyCount = null, commands = []} = {}) {
    if (likelyCount !== null && !isLikelyCount(likelyCount)) throw new RangeError('Invalid likelyCount');
    if ([top5, top6, likelyCount !== null].filter(Boolean).length > 1) {
        throw new TypeError('Choose at most one of likelyCount, top5 and top6');
    }
    const fixedCount = top5 ? 5 : likelyCount;
    const ranked = fixedCount !== null || top6;
    if (!Number.isInteger(rotateIndex) || !config.period_li[rotateIndex]) throw new RangeError('Invalid rotateIndex');
    if (wordRotateIndex !== undefined && (!Number.isInteger(wordRotateIndex) || !config.period_li[wordRotateIndex])) {
        throw new RangeError('Invalid wordRotateIndex');
    }
    // How many completions one letter's key may show; the clock IDs keep n_pred slots per letter either way.
    if (!Number.isInteger(wordsPerLetter) || wordsPerLetter < 1 || wordsPerLetter > keys.n_pred) throw new RangeError('Invalid wordsPerLetter');
    // Commands: one more word clock that offers the command, either when the letters typed so far can be its
    // word ({word: 'set', label: 'Settings'}), or after the host reports a rest with an 'idle' event, until the
    // next press ({idle: true, label: 'Settings', name: 'settings'}). An idle command can preserve
    // pending input when selected. The host acts on last_selection.command.
    if (!Array.isArray(commands) || commands.some(c => typeof c?.label !== 'string' ||
        (typeof c?.word !== 'string' && c?.idle !== true && c?.always !== true))) {
        throw new TypeError('commands must be [{word, label}] or have an idle or always trigger with a label and name');
    }
    commands = commands.map(c => {
        if (c.always === true) return {always: true, label: c.label, name: String(c.name ?? c.label)};
        if (c.idle === true) return {idle: true, preserveInput: c.preserveInput === true,
            label: c.label, name: String(c.name ?? 'idle')};
        return {word: c.word.toLowerCase(), label: c.label, name: c.word.toLowerCase()};
    });
    let initialized = false, ready = false, responseGate = false, wordComplete = false;
    let letters = null, words = null, delay = null, matrix = [];
    let typed = '', history = [], observations = [], prefix = [], best = [], rankedWords = [];
    let wordsByLetter = {}, bestWords = [], literal = null, topWord = '', valid = [], undoHint = null, command = null;
    let idleOffered = false;
    let scores = [], pressSeq = 0, phasedSeq = -1, lastSelection = null;
    let effects = [], layoutRevision = 0;
    const formattedObservations = () => observations.map(row => ({distrib: row.map((logProb, i) => ({text: alphabet[i], logProb}))}));
    function requestWords() {
        wordComplete = false;
        effects.push({type: 'predict-words', left: typed, distribs: formattedObservations(),
            numBest: Math.max(keys.num_best_fetch, fixedCount ?? 0), numPrefix: keys.num_prefix_fetch, config: 'nomon'});
    }
    function placeGroupedWords(length) {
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
        valid = [];
        alphabet.forEach((letter, i) => (wordsByLetter[letter] || []).forEach((_, slot) => valid.push(i * keys.n_pred + slot)));
        bestWords.forEach((_, slot) => valid.push(CLOCK_IDS.best + slot));
    }
    function placeWords() {
        layoutRevision++;
        const length = observations.length;
        if (ranked) {
            bestWords = rankedWords.filter(w => w.type === 'best');
            topWord = rankedWords[0]?.text ?? '';
            valid = rankedWords.map(w => w.clock_id);
        } else {
            placeGroupedWords(length);
        }
        literal = length > 0 ? {text: observations.map(row => alphabet[argMax(row)]).join('')} : null;
        if (literal) valid.push(CLOCK_IDS.literal);
        valid.push(CLOCK_IDS.undo);
        command = commands.find(c => c.always) ?? (length > 0 ? commands.find(c => c.word && (literal?.text === c.word ||
            bestWords.some(w => w.text.toLowerCase() === c.word))) : null) ??
            (idleOffered ? commands.find(c => c.idle) : null) ?? null;
        if (command) valid.push(CLOCK_IDS.command);
        undoHint = null;
        if (length > 0) undoHint = {text: 'to cursor', style: 'italic'};
        else if (history.length) {
            const removed = typed.slice(history[history.length - 1].length).trim().toLowerCase();
            if (removed) undoHint = {text: removed, style: 'bold'};
        }
        spaceWords(0);
    }
    function spaceWords(start) {
        const n = words.num_divs_time;
        valid.forEach((id, i) => {words.phases[id] = (start + Math.floor(i * n / valid.length)) % n;});
    }
    function dismissIdle() {
        if (!idleOffered) return;
        idleOffered = false;
        // Remove the clock immediately, even while the next prediction is in flight.
        if (command?.idle) placeWords();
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
        if (prior && scores[sorted[0]] - scores[sorted[1]] > config.max_init_diff) {
            scores[sorted[0]] = scores[sorted[1]] + config.max_init_diff;
        }
    }
    function wordLoaded(time) {
        if (!ready) {
            letters = createClocks(alphabet.length, config.period_li[rotateIndex], time);
            words = createClocks(CLOCK_IDS.undo + (commands.length ? 2 : 1), config.period_li[wordRotateIndex ?? rotateIndex], time);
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
        if (ranked) return rankedWords[id]?.text ?? '';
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
                if (ranked) {
                    const limit = fixedCount ?? (observations.length === 0 ? 3 : 6);
                    rankedWords = rankWords(event.data, observations.length, limit);
                } else {
                    prefix = normalizeWords(event.data.prefix, 'prefix');
                    best = normalizeWords(event.data.best, 'best');
                }
                wordComplete = true; responseCompleted(event.time); break;
            case 'frame': {
                if (!['letters', 'words'].includes(event.group)) throw new TypeError('frame.group must be letters or words');
                if (!ready) break;
                const group = event.group === 'letters' ? letters : words;
                // Replay consecutive frames without allocating an intermediate snapshot per tick.
                const ticks = event.ticks ?? 1;
                if (!Number.isSafeInteger(ticks) || ticks < 1) throw new RangeError('Invalid frame count');
                group.latest_time = event.time;
                group.phases = group.phases.map(phase => (phase + ticks % group.num_divs_time) % group.num_divs_time);
                break;
            }
            case 'space':
                if (!ready) break;
                dismissIdle();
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
                const selectedCommand = command;
                dismissIdle();
                if (winner === CLOCK_IDS.command) {
                    lastSelection.command = selectedCommand.name;
                    if (selectedCommand.always || selectedCommand.preserveInput) break;
                } else if (winner === CLOCK_IDS.undo) {
                    if (!observations.length && history.length) {typed = history.pop(); delay.rollback();}
                } else {
                    const committed = wordLabel(winner);
                    if (!committed) break;
                    history.push(typed); typed += committed + ' '; delay.update(location);
                }
                observations = []; requestWords(); break;
            }
            case 'speed-change':
                if (!Number.isInteger(event.index) || !config.period_li[event.index]) throw new RangeError('Invalid speed index');
                if (event.group === 'words') {
                    wordRotateIndex = event.index;
                    if (ready && words.period !== config.period_li[wordRotateIndex]) {
                        // Keep the first choice at its current angle. Re-space the
                        // other choices evenly so rounding can't merge nearby clocks.
                        const start = words.phases[valid[0]] / words.num_divs_time;
                        words = createClocks(words.phases.length, config.period_li[wordRotateIndex], words.latest_time);
                        spaceWords(Math.round(start * words.num_divs_time));
                    }
                    break;
                }
                if (event.group !== undefined && event.group !== 'letters') throw new TypeError('Invalid speed group');
                rotateIndex = event.index;
                // A legacy speed change still controls only the letter clocks after startup.
                if (ready) letters = createClocks(alphabet.length, config.period_li[rotateIndex], letters.latest_time);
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
