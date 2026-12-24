import {CLOCK_IDS} from './engine/session.mjs';

// Use the engine's active order, including controls and duplicate labels with
// distinct IDs. An Enter can clear the observations or dismiss Settings.
export function enterClockSnapshot(before, time) {
    const {words, valid_word_indices} = before;
    const ids = before.word_response_complete === false ? [] : valid_word_indices;
    const letters = before.observations.length;
    const clocks = ids.map(id => {
        const {label, phase} = words.clocks[id];
        let kind;
        if (id === CLOCK_IDS.undo) kind = 'undo';
        else if (id === CLOCK_IDS.command) kind = 'command';
        else if (id === CLOCK_IDS.literal) kind = 'literal';
        else if (id === (before.restore_id ?? before.spin?.restore_id)) kind = 'restore';
        else if (!letters) kind = 'next_word';
        else if (before.spin) kind = before.best_words.some(word => word.clock_id === id) ? 'whole_word' : 'completion';
        else kind = label.length === letters ? 'whole_word' : 'completion';
        return {id, label, kind, phase};
    });
    return {pending_letters_before: letters, enter_clock_count: clocks.length, enter_clocks: clocks,
        enter_period_s: words.period, enter_ticks_per_turn: words.num_divs_time,
        enter_frame_age_s: time - words.latest_time};
}

// Simulated clock durations exclude prediction waits. Human reports don't
// have that synthetic time base, so leave the time-weighted mean unset.
export function enterClockSummary(actions) {
    let total = 0, enters = 0, atEnter = 0, midword = 0, eight = 0;
    let seconds = 0, weighted = 0;
    for (const action of actions) {
        const n = action.enter_clock_count;
        total += n;
        if (action.key === 'enter') {
            enters++;
            atEnter += n;
            if (action.pending_letters_before) midword++;
            if (n === 8) eight++;
        }
        seconds += action.clock_seconds ?? 0;
        weighted += n * (action.clock_seconds ?? 0);
    }
    return {enter_presses: enters, mean_display: actions.length ? total / actions.length : null,
        mean_enter: enters ? atEnter / enters : null, mean_time: seconds ? weighted / seconds : null,
        midword_share: enters ? midword / enters : null, share_eight_at_enter: enters ? eight / enters : null};
}

// One reference phrase per page load keeps committed context and calibration independent.
function editDistance(reference, output) {
    let previous = Array.from({length: output.length + 1}, (_, i) => i);
    for (let i = 0; i < reference.length; i++) {
        const row = [i + 1];
        for (let j = 0; j < output.length; j++) {
            row.push(Math.min(row[j] + 1, previous[j + 1] + 1,
                previous[j] + Number(reference[i] !== output[j])));
        }
        previous = row;
    }
    return previous[output.length];
}

function latencySummary(requests) {
    const times = requests.filter(r => r.operation === 'words' && r.action > 0 && r.status === 'accepted')
        .map(r => r.latency_ms).sort((a, b) => a - b);
    const n = times.length;
    return {
        count: n,
        mean_ms: n ? times.reduce((a, b) => a + b, 0) / n : null,
        median_ms: n ? (times[Math.floor((n - 1) / 2)] + times[Math.floor(n / 2)]) / 2 : null,
        p95_ms: n ? times[Math.ceil(n * 0.95) - 1] : null,
        max_ms: n ? times[n - 1] : null,
    };
}

export class Experiment {
    constructor(reference, params) {
        this.start = performance.now();
        this.startedAt = new Date().toISOString();
        this.reference = reference;
        this.phraseId = params.get('phrase_id');
        this.seed = params.get('seed');
        this.actions = [];
        this.requests = [];
        this.connectionEvents = [];
        this.readyMs = null;
        this.finished = null;
    }

    elapsed() { return performance.now() - this.start; }

    request(details) {
        if (this.finished) return;
        const row = {action: this.actions.length, ...details, sent_ms: this.elapsed(), status: 'pending', latency_ms: null};
        this.requests.push(row);
        return (status, latency, reason) => {
            row.status = status;
            row.latency_ms = latency;
            if (reason) row.reason = String(reason);
        };
    }

    observe(event, before, after, timing) {
        if (this.finished) return;
        if (!before.ready && after.ready) this.readyMs = this.elapsed();
        if (before.eow?.view === 'waiting' && after.eow.view === 'menu') {
            const opening = this.actions.at(-1);
            opening.menu_wait_ms = this.elapsed() - opening.at_ms;
            opening.menu_source = after.eow.source;
        }
        if (!before.ready || !['space', 'enter'].includes(event.type)) return;
        const action = {key: event.type, at_ms: this.elapsed(), engine_time_s: event.time,
            ...enterClockSnapshot(before, event.time),
            typed: after.typed, speed_index: after.rotate_index, had_current_predictions: before.word_response_complete};
        if (before.eow) {
            action.eow = before.eow;
            if (before.eow.view === 'typing' && after.eow.view === 'menu') {
                action.menu_wait_ms = 0;
                action.menu_source = after.eow.source;
            }
            if (before.eow.view === 'menu') {
                action.space_period_s = before.letters.period;
                action.space_clocks = before.letters.clocks.filter(c => c.active).map(({id,label,phase}) => ({id,label,phase}));
            }
        }
        // Keep key as the logical engine action so existing word metrics still work.
        if (timing) action.word_speed_index = timing.wordSpeed;
        if (event.gesture) {
            action.physical_key = 'space';
            action.key_down_ms = event.downMs;
            // A hold takes effect at the threshold. Its duration becomes
            // available at keyup, possibly after a prediction reply.
            action.gesture = event.gesture;
        }
        if (timing?.letterRotations !== undefined) {
            action.physical_key = 'space';
            action.focus = event.type === 'enter' ? 'words' : 'letters';
            action.letter_rotations = timing.letterRotations;
            action.word_rotations = timing.wordRotations;
        }
        if (event.type === 'enter') {
            action.clock_id = after.last_selection?.id;
            action.choice = before.words.clocks[action.clock_id]?.label;
        } else if (before.eow?.view === 'menu') {
            action.clock_id = after.last_selection.id;
            // Keep Undo counts stable while space_clocks records its contextual label.
            action.choice = after.last_selection.command === 'undo' ? 'Undo' : before.letters.clocks[action.clock_id].label;
        } else {
            action.letter_log_likelihoods = after.observations.at(-1);
        }
        this.actions.push(action);
    }

    report(state) {
        if (this.finished) return structuredClone(this.finished);
        const output = state.typed.replace(/ $/, '');
        const targetWords = this.reference.split(' ');
        const baseline = this.reference.replaceAll(' ', '').length + targetWords.length;
        const charErrors = editDistance(this.reference, output);
        const wordErrors = editDistance(targetWords, output ? output.split(' ') : []);
        const timing = this.initialTiming;
        const letterPhase = state.letter_phase ?? this.letterPhase;
        return structuredClone({schema_version: 2, started_at: this.startedAt, duration_ms: this.elapsed(),
            model: this.model, letter_model: state.letter_model, theme: this.theme, initial_speed_index: this.initialSpeed,
            layout: this.layout, words_per_letter: this.wordsPerLetter, likely_count: this.likelyCount,
            prediction_position: this.predictionPosition,
            uniform_weight: state.uniform_weight,
            ...(this.layout === 'spin' && {spin_search: this.spinSearch, spin_uniform_weight: state.spin.uniform_weight,
                spin_completions: this.spinCompletions, spin_complete: this.spinComplete}),
            ...(state.phase_seed !== undefined && {phase_seed: state.phase_seed}),
            ...(letterPhase && {letter_phase: letterPhase}),
            ...(this.wordPhase && {word_phase: this.wordPhase}),
            ...(timing ? {switches: timing.letterRotations || timing.holdMs ? 1 : 2, initial_word_speed_index: timing.wordSpeed} : {}),
            ...(timing?.holdMs && {switch_mode: 'hold', hold_ms: timing.holdMs}),
            ...(timing?.letterRotations !== undefined ? {
                letter_rotations: timing.letterRotations, word_rotations: timing.wordRotations,
                rotations: timing.letterRotations === timing.wordRotations ? timing.letterRotations : null} : {}),
            phrase_id: this.phraseId, seed: this.seed,
            reference: this.reference, output, pending_letters: state.observations.length,
            ready_ms: this.readyMs, completed: false, actions: this.actions, requests: this.requests,
            connection_events: this.connectionEvents,
            summary: {presses: this.actions.length, baseline_presses: baseline,
                keystroke_savings_pct: 100 * (1 - this.actions.length / baseline),
                reference_characters: this.reference.length, character_errors: charErrors,
                cer: charErrors / this.reference.length, reference_words: targetWords.length,
                word_errors: wordErrors, wer: wordErrors / targetWords.length, exact: this.reference === output,
                enter_clocks: enterClockSummary(this.actions), word_latency: latencySummary(this.requests)}});
    }
}

// Experiment setup uses a fresh navigation so startup requests belong to this trial.
export function setupExperiment(params) {
    const reference = (params.get('reference') || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!/^[a-z']+( [a-z']+)*$/.test(reference)) {
        const form = document.getElementById('experiment-setup');
        document.body.replaceChildren(form);
        form.hidden = false;
        form.elements.reference.value = reference;
        form.elements.predictor.value = params.get('api') === 'legacy' ? 'legacy' : params.get('model') || 'subword';
        form.onsubmit = event => {
            event.preventDefault();
            const model = form.elements.predictor.value;
            params.delete('api');
            params.delete('model');
            params.set(model === 'legacy' ? 'api' : 'model', model);
            params.set('reference', form.elements.reference.value);
            location.search = params;
        };
        return null;
    }
    const panel = document.getElementById('experiment-panel');
    panel.hidden = false;
    document.getElementById('trial-reference').textContent = reference;
    return new Experiment(reference, params);
}

export function exposeExperiment(trial, keyboard) {
    const getState = () => keyboard.engine_snapshot;
    const finish = () => {
        if (!trial.finished) {
            trial.finished = trial.report(getState());
            trial.finished.completed = true;
        }
        return structuredClone(trial.finished);
    };
    window.quickClickExperiment = Object.freeze({state: () => structuredClone(getState()),
        report: () => trial.report(getState()), finish});
    document.getElementById('trial-finish').onclick = () => {
        const report = finish();
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([JSON.stringify(report)], {type: 'application/json'}));
        link.download = 'quickclick-' + report.model + '-' + report.started_at.replace(/:/g, '-') + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(link.href), 1000);
        document.getElementById('trial-finish').textContent = 'Download results again';
    };
}
