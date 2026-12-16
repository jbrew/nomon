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

    observe(event, before, after) {
        if (this.finished) return;
        if (!before.ready && after.ready) this.readyMs = this.elapsed();
        if (!before.ready || !['space', 'enter'].includes(event.type)) return;
        const action = {key: event.type, at_ms: this.elapsed(), engine_time_s: event.time,
            typed: after.typed, speed_index: after.rotate_index, had_current_predictions: before.word_response_complete};
        if (event.type === 'enter') {
            action.clock_id = after.last_selection?.id;
            action.choice = before.words.clocks[action.clock_id]?.label;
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
        return structuredClone({schema_version: 1, started_at: this.startedAt, duration_ms: this.elapsed(),
            model: this.model, theme: this.theme, initial_speed_index: this.initialSpeed,
            layout: this.layout, words_per_letter: this.wordsPerLetter, phrase_id: this.phraseId, seed: this.seed,
            reference: this.reference, output, pending_letters: state.observations.length,
            ready_ms: this.readyMs, completed: false, actions: this.actions, requests: this.requests,
            connection_events: this.connectionEvents,
            summary: {presses: this.actions.length, baseline_presses: baseline,
                keystroke_savings_pct: 100 * (1 - this.actions.length / baseline),
                reference_characters: this.reference.length, character_errors: charErrors,
                cer: charErrors / this.reference.length, reference_words: targetWords.length,
                word_errors: wordErrors, wer: wordErrors / targetWords.length, exact: this.reference === output,
                word_latency: latencySummary(this.requests)}});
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
