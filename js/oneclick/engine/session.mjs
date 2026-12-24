import * as config from './config.mjs';
import * as keys from './keyboard-config.mjs';
import {UserDelayModel, SpacedArray, logAddExp, argMax} from './math.mjs';
import {EndOfWord, nextLetterScores} from './eow.mjs';
import {Spin, spinDefaults} from './spin.mjs';
import {defaultLetterModel, localLetterScores, shuffleLetterRanks} from './letter-model.mjs';
import {HybridLetters} from './hybrid.mjs';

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

// Only for replaying historical recordings with their original service responses.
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

// Work on display choices only. Preserve the model's ranking for the text
// preview and letter placement. EOW uses the overflow for its More menu.
function offerRestore(choices, text, limit, perLetter = null) {
    if (!text) return choices;
    const key = text.toLowerCase();
    const match = choices.findIndex(w => w.text.toLowerCase() === key);
    const row = choices.slice();
    if (match >= 0 && match < limit) {
        row[match] = {...row[match], text, type: 'restore'};
        return row;
    }
    if (match >= 0) row.splice(match, 1);
    if (perLetter !== null) {
        const same = row.filter(w => w.text[0].toLowerCase() === key[0]);
        if (same.length === perLetter) row.splice(row.indexOf(same.at(-1)), 1);
    }
    row.splice(limit - 1, 0, {type: 'restore', text});
    return row;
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
export function createOneClickEngine({spin = false,
    rotateIndex = spin ? spinDefaults.letterSpeed : config.default_rotate_ind,
    wordRotateIndex = spin ? spinDefaults.wordSpeed : undefined,
    useClickOffset = keys.use_click_offset, wordsPerLetter = keys.n_pred, top5 = false, top6 = false,
    likelyCount = null, eow = false, spinSearch, spinCompletions, spinComplete,
    letterModel = defaultLetterModel, unigrams, letterPhase = null, phaseSeed = 0,
    uniformWeight, spinUniformWeight, wordPhase = null, commands = [], initialDelay} = {}) {
    const replay = letterModel === 'replay';
    // Old Spin configurations used a layout-specific option. An explicit
    // uniformWeight, including zero, always takes precedence.
    const legacyWeight = spin && uniformWeight === undefined && spinUniformWeight !== undefined;
    if (replay) uniformWeight = 0;
    else if (legacyWeight) uniformWeight = spinUniformWeight;
    else if (uniformWeight === undefined) uniformWeight = spin ? spinDefaults.uniformWeight : 0;
    if (!Number.isFinite(uniformWeight) || uniformWeight < 0 || uniformWeight > 1) {
        throw new RangeError(legacyWeight ? 'Invalid spinUniformWeight' : 'Invalid uniformWeight');
    }
    const hybrid = letterModel === 'hybrid' ? new HybridLetters(unigrams, spin ? undefined : 0) : null;
    if (!replay && !hybrid && letterModel !== 'bigram' && letterModel !== 'trigram') throw new RangeError('Invalid letterModel');
    if (likelyCount !== null && !isLikelyCount(likelyCount)) throw new RangeError('Invalid likelyCount');
    if ([top5, top6, likelyCount !== null].filter(Boolean).length > 1) {
        throw new TypeError('Choose at most one of likelyCount, top5 and top6');
    }
    if (eow && (likelyCount !== null || top5 || top6 || commands.length)) {
        throw new TypeError('EOW supplies its own predictions and commands');
    }
    if (spin && (eow || likelyCount !== null || top5 || top6 || commands.length)) {
        throw new TypeError('Spin supplies its own predictions and Undo');
    }
    if (spin) {
        letterPhase = replay ? 'blend' : letterPhase ?? spinDefaults.letterPhase;
        if (!['shuffle', 'blend'].includes(letterPhase)) throw new RangeError('Invalid Spin letterPhase');
    }
    const cycle = spin ? new Spin(spinCompletions, spinComplete, spinSearch) : null;
    const end = eow ? new EndOfWord() : null;
    const fixedCount = eow ? 3 : top5 ? 5 : likelyCount;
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
    // EOW reserves letterPhase for its optional Bonaker timing offset.
    const placement = spin ? letterPhase : hybrid ? 'shuffle' : null;
    const shuffle = placement === 'shuffle';
    if (shuffle) phaseSeed = String(phaseSeed);
    const localOnly = !replay && (shuffle || (!end && !cycle));
    const matrix = replay ? [] : null;
    let initialized = false, ready = false, responseGate = !replay, wordComplete = false;
    // Carry only learned parameters across phrases. Historical recordings
    // expect the original single checkpoint on Undo.
    const calibration = new UserDelayModel(initialDelay, !replay);
    let letters = null, words = null, delay = null;
    let typed = '', history = [], observations = [], prefix = [], best = [], rankedWords = [];
    let restoreWord = null, restoreId = null;
    let wordsByLetter = {}, bestWords = [], literal = null, topWord = '', valid = [], undoHint = null, command = null;
    let idleOffered = false;
    let scores = [], pressSeq = 0, phasedSeq = -1, lastSelection = null;
    let effects = [], layoutRevision = 0, spellingRevision = 0;
    const formattedObservations = (rows = observations) => rows.map(row => ({distrib: row.map((logProb, i) => ({text: alphabet[i], logProb}))}));
    function undoTarget() {
        if (observations.length || end?.previous) {
            if (replay) return {text: 'to cursor', style: 'italic'};
            return {text: 'Clear spelling', label: end ? 'Clear spelling' : 'Undo spelling'};
        }
        if (!history.length) return null;
        const text = typed.slice(history.at(-1).length).trim();
        return replay ? {text: text.toLowerCase(), style: 'bold'} : {text, label: 'Undo “' + text + '”'};
    }
    function undoWord() {
        const previous = history.pop();
        const removed = typed.slice(previous.length, -1);
        typed = previous;
        delay.rollback();
        return replay ? null : removed;
    }
    function requestWords(deleted = null) {
        // Advance once per new spelling state, even when it needs multiple searches.
        spellingRevision++;
        wordComplete = false;
        restoreWord = deleted;
        end?.begin(observations.length);
        const request = {type: 'predict-words', left: typed,
            numBest: Math.max(keys.num_best_fetch, fixedCount ?? 0), numPrefix: keys.num_prefix_fetch, config: 'nomon'};
        if (cycle) {
            for (const {spin, rows} of cycle.begin(observations, restoreWord)) {
                effects.push({...request, spin, distribs: formattedObservations(rows)});
            }
        } else {
            const revision = end ? {eowRevision: end.revision} : replay ? {} : {wordRevision: spellingRevision};
            effects.push({...request, distribs: formattedObservations(), ...revision});
        }
        // Clear expired choices immediately, even when the next reply is slow.
        // EOW rebuilds its menu separately on every action.
        if (ready && !replay && !end && (restoreId !== null || (!history.length && !observations.length))) {
            prefix = [];
            rankedWords = [];
            topWord = '';
            placeWords();
        }
        restoreId = null;
    }
    function placeGroupedWords(length) {
        wordsByLetter = {};
        const selected = [], counts = {};
        for (const option of prefix) {
            if (selected.length >= keys.num_prefix_words) break;
            if (!option.text || option.text.length <= length) continue;
            const letter = option.text.charAt(length).toLowerCase();
            if ((counts[letter] ?? 0) >= wordsPerLetter) continue;
            counts[letter] = (counts[letter] ?? 0) + 1;
            selected.push(option);
        }
        const choices = offerRestore(selected, wordComplete && restoreWord, keys.num_prefix_words, wordsPerLetter);
        for (const option of choices.slice(0, keys.num_prefix_words)) {
            const letter = option.text.charAt(length).toLowerCase();
            const group = wordsByLetter[letter] ??= [];
            if (option.type === 'restore') restoreId = alphabet.indexOf(letter) * keys.n_pred + group.length;
            group.push(option);
        }
        bestWords = length > 0 ? best.filter(w => w.text.length === length).slice(0, keys.n_best) : [];
        topWord = bestWords[0]?.text ?? prefix.find(w => w.text.length > length)?.text ?? '';
        valid = [];
        alphabet.forEach((letter, i) => (wordsByLetter[letter] || []).forEach((_, slot) => valid.push(i * keys.n_pred + slot)));
        bestWords.forEach((_, slot) => valid.push(CLOCK_IDS.best + slot));
    }
    function placeWords() {
        layoutRevision++;
        restoreId = null;
        const length = observations.length;
        literal = !cycle && length > 0 ? {text: observations.map(row => alphabet[argMax(row)]).join('')} : null;
        undoHint = undoTarget();
        if (cycle) {
            restoreId = cycle.restoreId;
            bestWords = rankedWords.filter(w => w.type === 'best');
            // A local Restore choice is never a prediction for the text preview.
            topWord = length ? rankedWords.reduce((top, w) => !top || w.logprob > top.logprob ? w : top, null)?.text ?? ''
                : cycle.continuations[0]?.text ?? '';
            valid = rankedWords.map(w => w.clock_id);
            if (undoHint) valid.push(CLOCK_IDS.undo);
            spaceClocks(words, valid);
            return;
        }
        if (end) {
            const menu = end.view === 'menu';
            const list = menu ? end.alternatives(literal) : end.display.slice(0, 3);
            rankedWords = list.map((w, clock_id) => ({...w, clock_id}));
            restoreId = rankedWords.find(w => w.type === 'restore')?.clock_id ?? null;
            bestWords = rankedWords.filter(w => w.type === 'best');
            topWord = end.mixed[0]?.text ?? literal?.text ?? '';
            valid = rankedWords.map(w => w.clock_id);
            command = menu ? null : {name: 'eow', label: length ? 'End of word' : 'More'};
            if (menu && literal) valid.push(CLOCK_IDS.literal);
            if (!menu) valid.push(CLOCK_IDS.command);
            if (end.view === 'waiting') valid = [];
            spaceEowRow(words, valid, menu ? 'choice' : 'main');
            return;
        }
        if (ranked) {
            restoreId = rankedWords.find(w => w.type === 'restore')?.clock_id ?? null;
            bestWords = rankedWords.filter(w => w.type === 'best');
            valid = rankedWords.map(w => w.clock_id);
        } else {
            placeGroupedWords(length);
        }
        if (literal) valid.push(CLOCK_IDS.literal);
        // Only historical recordings included an empty Undo at sentence start.
        if (undoHint || replay) valid.push(CLOCK_IDS.undo);
        command = commands.find(c => c.always) ?? (length > 0 ? commands.find(c => c.word && (literal?.text === c.word ||
            bestWords.some(w => w.text.toLowerCase() === c.word))) : null) ??
            (idleOffered ? commands.find(c => c.idle) : null) ?? null;
        if (command) valid.push(CLOCK_IDS.command);
        spaceClocks(words, valid);
    }
    function spaceClocks(group, ids, start = 0) {
        const n = group.num_divs_time;
        ids.forEach((id, i) => {group.phases[id] = (start + Math.floor(i * n / ids.length)) % n;});
    }
    function spaceEowRow(group, ids, row) {
        const start = end.wordShift(row, observations.length, ids.length, group.num_divs_time, wordPhase);
        spaceClocks(group, ids, start);
    }
    function retimeChoices(group, ids, period) {
        // Keep the first active choice at its current angle and avoid rounding other clocks onto it.
        const start = (group.phases[ids[0]] ?? 0) / group.num_divs_time;
        const next = createClocks(group.phases.length, period, group.latest_time);
        spaceClocks(next, ids, Math.round(start * next.num_divs_time));
        return next;
    }
    const actions = () => end.actions(observations.length, undoHint);
    const activeActions = choices => choices.flatMap((action, i) => action.active ? [i] : []);
    function openMenu() {
        end.open();
        placeWords();
        if (end.view === 'menu') {
            // Space still selects the actions, but both menu rows use the word period.
            letters = createClocks(alphabet.length, words.period, letters.latest_time);
            spaceEowRow(letters, activeActions(actions()), 'action');
        }
    }
    function selectAction(time, frame) {
        const choices = actions();
        const selection = closest(frame, activeActions(choices), time);
        const {command} = choices[selection.id];
        lastSelection = {...selection, command};
        end.view = 'typing';
        if (command === 'undo' || command === 'spell-again') {
            const deleted = command === 'undo' && !observations.length && !end.previous && history.length
                ? undoWord() : null;
            end.restart(command === 'spell-again' ? observations : null);
            observations = [];
            requestWords(deleted);
        }
        placeWords();
        rephaseLetters();
    }
    function closest(group, ids, time) {
        let winner = ids[0], distance = Infinity, location = 0;
        const offset = useClickOffset ? delay.get_offset() : 0;
        for (const id of ids) {
            const value = group.phases[id] * group.period / group.num_divs_time +
                (time - group.latest_time) - group.period * config.frac_period;
            if (Math.abs(value - offset) < distance) {winner = id; location = value; distance = Math.abs(value - offset);}
        }
        return {id: winner, location};
    }
    function dismissIdle() {
        if (!idleOffered) return;
        idleOffered = false;
        // Remove the clock immediately, even while the next prediction is in flight.
        if (command?.idle) placeWords();
    }
    // The next press is at the first position not yet repeated.
    const repeatScores = () => end?.previous?.[observations.length];
    function rephaseLetters() {
        // Every menu exit restores the full alphabet at the current letter speed.
        if (letters.period !== config.period_li[rotateIndex]) {
            letters = createClocks(alphabet.length, config.period_li[rotateIndex], letters.latest_time);
        }
        let prior = null;
        const saved = repeatScores();
        const last = observations[observations.length - 1];
        if (saved) {
            phasedSeq = pressSeq;
        } else if (!replay) {
            prior = hybrid ? hybrid.scores(observations) : localLetterScores(observations, letterModel);
            scores = prior;
            phasedSeq = pressSeq;
        } else if (pressSeq !== phasedSeq && last?.length === alphabet.length &&
            alphabet.every((_, i) => matrix[i]?.length === alphabet.length)) {
            prior = Array(alphabet.length).fill(-Infinity);
            for (let i = 0; i < alphabet.length; i++) for (let j = 0; j < alphabet.length; j++) {
                prior[j] = logAddExp(prior[j], last[i] + matrix[i][j]);
            }
            scores = prior;
            phasedSeq = pressSeq;
        }
        // Always mix with a fresh prior, never with previously blended scores.
        if (!localOnly && (cycle || (end && !end.previous)) && (prior || !last)) {
            scores = nextLetterScores(cycle?.continuations ?? end.mixed, observations.length, prior);
        }
        // Sort from natural order on every call; ties do not inherit the previous ranking.
        const weights = saved ?? scores;
        const sorted = alphabet.map((_, i) => i).sort((a,b) => weights[b] - weights[a]);
        // Preserve the exact rank order of the saved evidence on Spell again.
        if (shuffle && !end?.previous) shuffleLetterRanks(sorted, phaseSeed, spellingRevision);
        const spaced = new SpacedArray(letters.num_divs_time).arr;
        const shift = end?.letterShift(observations.length, rotateIndex, letterPhase) ?? 0;
        sorted.forEach((id, rank) => {
            const phase = spaced[rank % letters.num_divs_time];
            letters.phases[id] = shift ? (phase + shift) % letters.num_divs_time : phase;
        });
        if (replay && scores === prior && scores[sorted[0]] - scores[sorted[1]] > config.max_init_diff) {
            scores[sorted[0]] = scores[sorted[1]] + config.max_init_diff;
        }
    }
    function wordLoaded(time) {
        const initial = !ready;
        if (initial) {
            letters = createClocks(alphabet.length, config.period_li[rotateIndex], time);
            words = createClocks(CLOCK_IDS.undo + (end || commands.length ? 2 : 1), config.period_li[wordRotateIndex ?? rotateIndex], time);
            delay = calibration; scores = alphabet.map(() => 0); ready = true;
        }
        placeWords();
        // Locally ranked clocks and EOW repeat clocks started moving at the press.
        if (initial || (!localOnly && !end?.previous)) rephaseLetters();
    }
    function responseCompleted(time) {
        // Only old recordings wait for a second response at initialization.
        if (responseGate) wordLoaded(time);
        else responseGate = true;
    }
    function wordLabel(id) {
        if (id === CLOCK_IDS.undo) return 'Undo';
        if (id === CLOCK_IDS.command) return command?.label ?? '';
        if (id === CLOCK_IDS.literal) return literal?.text ?? '';
        if (cycle) return rankedWords.find(w => w.clock_id === id)?.text ?? '';
        if (ranked) return rankedWords[id]?.text ?? '';
        if (id >= CLOCK_IDS.best) return bestWords[id - CLOCK_IDS.best]?.text ?? '';
        return wordsByLetter[alphabet[Math.floor(id / keys.n_pred)]]?.[id % keys.n_pred]?.text ?? '';
    }
    function snapshot() {
        const menu = end?.view === 'menu' ? actions() : null;
        const describe = (group, letterGroup) => {
            if (!group) return null;
            const phases = letterGroup && menu ? group.phases.slice(0, menu.length) : group.phases;
            return {...group, phases, clocks: phases.map((phase, id) => ({
                id, label: letterGroup ? (menu ? menu[id].label : alphabet[id]) : wordLabel(id),
                active: letterGroup ? (menu ? menu[id].active : end?.view !== 'waiting') : valid.includes(id),
                phase, angle: phaseAngle(group, id)}))};
        };
        return copy({ready, ...(end && {eow: end.snapshot()}), ...(cycle && {spin: {revision: cycle.revision,
            search: cycle.search, completions: cycle.completions, complete: cycle.complete, uniform_weight: uniformWeight,
            ...(cycle.restoreId !== null && {restore_id: cycle.restoreId})}}),
            ...(restoreId !== null && {restore_id: restoreId}),
            layout_revision: layoutRevision, typed, typed_versions: history, observations, formatted_observations: formattedObservations(),
            words_by_letter: wordsByLetter, best_words: bestWords, literal_word: literal, top_word: topWord,
            valid_word_indices: valid, undo_hint: undoHint, letters: describe(letters, true), words: describe(words, false),
            delay_model: delay && {...delay}, cscores: repeatScores() ?? scores, press_seq: pressSeq, phased_seq: phasedSeq,
            ...(replay ? {transition_matrix: Array.from(matrix, row => row ?? null)}
                : {letter_model: letterModel, uniform_weight: uniformWeight}),
            ...(!end && placement && {letter_phase: placement}), ...(shuffle && {phase_seed: phaseSeed}),
            word_response_complete: wordComplete, last_selection: lastSelection, rotate_index: rotateIndex});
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
                if (replay) effects = alphabet.map((left, index) => ({type: 'predict-characters', index, left}));
                requestWords(); break;
            case 'character-response':
                // Existing simulation traces may include cached character rows.
                if (!replay) break;
                if (!Number.isInteger(event.index) || event.index < 0 || event.index >= alphabet.length) throw new RangeError('Invalid character index');
                matrix[event.index] = formatCharacters(event.data.results);
                if (alphabet.every((_, i) => matrix[i])) responseCompleted(event.time);
                break;
            case 'prediction-response':
                // Older synchronous callers supply untagged replies. Both browser
                // transports echo the request revision, even across reconnects.
                if (event.wordRevision !== undefined && (event.wordRevision !== spellingRevision || wordComplete)) break;
                if (cycle) {
                    const choices = cycle.receive(event.spin, event.data);
                    if (!choices) break;
                    rankedWords = choices;
                } else if (end) {
                    if (event.eowRevision !== end.revision || wordComplete) break;
                    end.mixed = rankWords(event.data, observations.length, Infinity);
                    end.display = offerRestore(end.mixed, restoreWord, 3);
                } else if (ranked) {
                    const limit = fixedCount ?? (observations.length === 0 ? 3 : 6);
                    rankedWords = rankWords(event.data, observations.length, limit);
                    topWord = rankedWords[0]?.text ?? '';
                    if (restoreWord) rankedWords = offerRestore(rankedWords, restoreWord, limit)
                        .slice(0, limit).map((w, clock_id) => ({...w, clock_id}));
                } else {
                    prefix = normalizeWords(event.data.prefix, 'prefix');
                    best = normalizeWords(event.data.best, 'best');
                }
                wordComplete = true; responseCompleted(event.time); break;
            case 'eow-response':
            case 'eow-timeout':
                if (!end || event.eowRevision !== end.revision || end.complete !== null) break;
                if (event.type === 'eow-timeout' && end.view !== 'waiting') break;
                end.receive(rankWords({best: event.data?.best}, observations.length, 7),
                    event.type === 'eow-timeout' ? 'timeout' : event.data ? 'complete' : 'mixed-fallback');
                if (end.view === 'waiting') openMenu();
                break;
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
            case 'space': {
                if (!ready || end?.view === 'waiting') break;
                // Tap/hold classification can span many frames, including a wrap
                // through noon. Score the original frame without rewinding the UI.
                const frame = event.pressFrame ?? letters;
                if (end?.view === 'menu') {selectAction(event.time, frame); break;}
                dismissIdle();
                pressSeq++;
                const row = frame.phases.map(phase => delay.log_likelihood(
                    phase * frame.period / frame.num_divs_time + (event.time - frame.latest_time) - frame.period * config.frac_period));
                // Mix once per physical press, before local ranking and folding repeated spellings.
                // The uniform component is a density over the current letter rotation.
                if (uniformWeight) {
                    const floor = uniformWeight / frame.period;
                    for (let i = 0; i < row.length; i++) {
                        row[i] = Math.log((1 - uniformWeight) * Math.exp(row[i]) + floor);
                    }
                }
                if (end) observations = end.append(observations, row);
                else observations.push(row);
                requestWords();
                if (localOnly || end?.previous) rephaseLetters();
                break;
            }
            case 'enter': {
                if (!ready || !valid.length || (!replay && !wordComplete)) break;
                lastSelection = closest(event.pressFrame ?? words, valid, event.time);
                const {id: winner, location} = lastSelection;
                const selectedCommand = command;
                let deleted = null;
                dismissIdle();
                if (winner === CLOCK_IDS.command) {
                    lastSelection.command = selectedCommand.name;
                    if (end) {openMenu(); break;}
                    if (selectedCommand.always || selectedCommand.preserveInput) break;
                } else if (winner === CLOCK_IDS.undo) {
                    if (!observations.length && history.length) {
                        deleted = undoWord();
                    }
                } else {
                    const committed = wordLabel(winner);
                    if (!committed) break;
                    history.push(typed); typed += committed + ' '; delay.update(location);
                }
                observations = [];
                end?.restart();
                requestWords(deleted);
                if (end) {placeWords(); rephaseLetters();}
                else if (localOnly) rephaseLetters();
                break;
            }
            case 'speed-change':
                if (!Number.isInteger(event.index) || !config.period_li[event.index]) throw new RangeError('Invalid speed index');
                if (event.group === 'words') {
                    wordRotateIndex = event.index;
                    if (ready && words.period !== config.period_li[wordRotateIndex]) {
                        words = retimeChoices(words, valid, config.period_li[wordRotateIndex]);
                        if (end?.view === 'menu') letters = retimeChoices(letters, activeActions(actions()), words.period);
                    }
                    break;
                }
                if (event.group !== undefined && event.group !== 'letters') throw new TypeError('Invalid speed group');
                rotateIndex = event.index;
                if (end?.view === 'menu') break;
                if (ready) letters = createClocks(alphabet.length, config.period_li[rotateIndex], letters.latest_time);
                if (ready && (localOnly || end?.previous || ((end || cycle) && wordComplete))) rephaseLetters();
                break;
            case 'word-clock-reflow':
                if (ready && (end || cycle)) layoutRevision++;
                else if (ready) placeWords();
                break;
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
