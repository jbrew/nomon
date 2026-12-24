import {PredictionClient} from './vendor/textslinger/client.mjs';
import {key_chars as alphabet} from './engine/keyboard-config.mjs';

const DEFAULT_SERVER = 'https://textslinger.imagineville.org:8443';

function logValue(value) {
    if (value === '-inf') return -Infinity;
    if (!Number.isFinite(value)) throw new Error('Invalid TextSlinger probability');
    return value;
}

// Kept for offline experiments that decode archived lookahead results.
export function matrixResponses(effects, data) {
    const rows = new Map(data.futures.map(row => [row.tag, row.characters.predictions]));
    return effects.map(({index, left}) => {
        const predictions = rows.get(left);
        if (!predictions?.length) throw new Error('Missing TextSlinger transition row');
        const results = predictions.map(({character, probability}) => ({
            token: character,
            logProb: logValue(probability.log_lower_bound ?? probability.log_retained_joint_mass),
        }));
        return {type: 'character-response', index, data: {results}};
    });
}

export function wordResponse(data, clicks, spinMixed = false) {
    const prefix = [], best = [];
    for (const [rank, item] of data.words.predictions.entries()) {
        const {word, probability} = item;
        // Each endpoint contribution includes its 0.5 mixture weight. Undo that
        // weight before comparing to shorter, complete-only Spin searches.
        const endpoint = word.length === clicks ? item.complete_input_probability : item.autocomplete_probability;
        const logprob = spinMixed && endpoint ? logValue(endpoint.log_retained_joint_mass) + Math.LN2
            : logValue(probability.log_retained_joint_mass);
        if (!Number.isFinite(logprob)) continue;
        // Preserve service order for equal scores when the two lists are merged.
        if (word.length > clicks) prefix.push({text: word, logprob, rank});
        else if (clicks > 0 && word.length === clicks) best.push({text: word, logprob, rank});
    }
    // Spin must compare requests that group the same presses differently.
    // Preserve the common factor removed by TextSlinger for this request.
    const removedEventLogScale = data.words.evidence?.removed_event_log_scale;
    return [{type: 'prediction-response', data: {prefix, best,
        ...(removedEventLogScale !== undefined && {removedEventLogScale})}}];
}

// QuickClick and RCS share the search budget even when they request different list sizes.
function wordSearch(lane, left, nbest) {
    return {
        operation: 'words', lane, left_context: left, nbest,
        word_spelling_characters: alphabet, word_ending_characters: [' '],
        word_config: {beam_best: 8, max_active_hypotheses: 320},
    };
}

export function completionRequest(left, count) {
    return {...wordSearch('completion', left, count), input_channel: {complete_prior: 0}};
}

export function wordRequest(effect, completeOnly = false) {
    const {spin} = effect;
    const exact = completeOnly || spin?.length > 0;
    const spinStart = spin && effect.distribs.length === 0;
    const lane = spin ? 'spin-' + spin.length : completeOnly ? 'eow-complete' : 'noisy-current';
    return {
        ...wordSearch(lane, effect.left, exact ? 7 : 200),
        input_channel: {complete_prior: exact ? 1 : spinStart ? 0 : 0.5, channel_insertion_probability: 0,
            channel_deletion_probability: 0, uniform_mixture_probability: 0},
        input_events: effect.distribs.map(({distrib}) => ({
            // The protocol requires a background density even when insertion probability is zero.
            channel_insertion_log_density: 0,
            alternatives: distrib.map(({text, logProb}) => ({
                character: text, log_likelihood: logProb === -Infinity ? '-inf' : logProb,
            })),
        })),
    };
}

// Keep the latest full snapshot in each lane until its reply is accepted. A new
// connection replays outstanding work, including initialization if it was interrupted.
export function createTextSlingerTransport({model = 'subword', server = DEFAULT_SERVER,
    onStatus = () => {}, recordLatency = () => {}, trial} = {}) {
    const sessionId = Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('');
    const pending = new Map();
    const errors = new Map();
    let client = null, connected = false, retryTimer = null, retryDelay = 1000;
    let revision = 0, serial = 0;

    function retryConnection(connection, message = 'Prediction server disconnected. Reconnecting…') {
        if (connection !== client) return;
        connected = false;
        client = null;
        connection.close();
        onStatus(message);
        retryTimer = setTimeout(() => {
            retryTimer = null;
            connect();
        }, retryDelay);
        retryDelay = Math.min(15000, retryDelay * 2);
    }

    async function send(connection, job) {
        const {lane} = job.payload;
        const requestId = String(++serial);
        const isWordRequest = job.payload.operation === 'words';
        const label = `[QuickClick ${model} #${requestId}]`;
        if (isWordRequest && lane !== 'completion') console.log(label, 'left context', JSON.stringify(job.payload.left_context));
        const done = trial?.request({request_id: requestId, revision: job.payload.revision, lane, attempt: ++job.attempt,
            action: job.action, operation: job.payload.operation, left_context: job.payload.left_context ?? null,
            word_config: job.payload.word_config, nbest: job.payload.nbest,
            clicks: job.payload.input_events?.length ?? null});
        const started = performance.now();
        let response;
        try {
            ({response} = await connection.predict({...job.payload, request_id: requestId}));
        } catch (error) {
            done?.('failed', performance.now() - started, error.message);
            if (pending.get(lane) !== job || connection !== client) return;
            if (job.fallback) {
                pending.delete(lane);
                job.fallback();
                return;
            }
            retryConnection(connection);
            return;
        }
        const elapsed = performance.now() - started;
        if (connection !== client || pending.get(lane) !== job) {
            done?.('superseded', elapsed, response.status);
            return;
        }
        let events;
        try {
            if (response.status !== 'ok') {
                const reason = typeof response.error === 'string' ? response.error : response.status;
                throw new Error(reason);
            }
            events = job.events(response.data);
        } catch (error) {
            done?.(response.status === 'replaced' ? 'superseded' : 'failed', elapsed, error.message);
            if (job.fallback) {
                pending.delete(lane);
                job.fallback();
                return;
            }
            errors.set(lane, 'Prediction failed (' + model + '): ' + error.message);
            // Retry temporary server failures after backoff. A newer click supersedes this job.
            if (['timeout', 'overloaded', 'unavailable'].includes(response.status)) {
                retryConnection(connection, errors.get(lane) + '. Retrying…');
                return;
            }
            pending.delete(lane);
            onStatus(errors.get(lane));
            // An invalid result for one length must not disable every Enter target.
            if (lane.startsWith('spin-')) job.respond({type: 'prediction-response', data: {prefix: [], best: []}});
            return;
        }
        done?.('accepted', elapsed);
        pending.delete(lane);
        if (isWordRequest) {
            if (!lane.startsWith('spin-')) recordLatency(elapsed);
            if (lane !== 'completion') console.log(label, 'top word predictions', response.data.words.predictions.slice(0, 5).map(item => item.word));
        }
        errors.delete(lane);
        retryDelay = 1000;
        onStatus(errors.values().next().value || '');
        for (const event of events) job.respond(event);
    }

    async function connect() {
        const connection = new PredictionClient(server, 'websocket');
        client = connection;
        try {
            await connection.open();
        } catch {
            retryConnection(connection);
            return;
        }
        connected = true;
        connection.socket.addEventListener('close', () => retryConnection(connection));
        onStatus(errors.values().next().value || '');
        for (const job of pending.values()) send(connection, job);
    }

    function queue(payload, events, respond, fallback) {
        const job = {payload: {...payload, session_id: sessionId, revision, model}, events, respond, fallback,
            action: trial?.actions.length, attempt: 0};
        pending.set(payload.lane, job);
        if (connected) send(client, job);
    }

    return (effects, respond) => {
        if (!effects.length) return;
        revision++;
        let remaining = effects.filter(effect => effect.spin).length;
        const started = performance.now();
        if (remaining) {
            // Drop any longer, obsolete searches too, including on reconnect.
            for (const lane of pending.keys()) if (lane.startsWith('spin-')) pending.delete(lane);
            for (const lane of errors.keys()) if (lane.startsWith('spin-')) errors.delete(lane);
        }
        for (const effect of effects) {
            if (effect.type === 'predict-words') {
                const {eowRevision, distribs} = effect;
                const decode = data => wordResponse(data, distribs.length, effect.spin?.length === 0 && distribs.length > 0);
                if (effect.spin) {
                    queue(wordRequest(effect), data => {
                        if (distribs.length && !Number.isFinite(data.words.evidence?.removed_event_log_scale)) {
                            throw new Error('Missing TextSlinger event scale for Spin');
                        }
                        return decode(data);
                    }, event => {
                        // The user waits for the entire row, not the average lane.
                        if (--remaining === 0) recordLatency(performance.now() - started);
                        respond({...event, spin: effect.spin});
                    });
                    continue;
                }
                if (eowRevision === undefined) {
                    queue(wordRequest(effect), decode, event => respond({...event, wordRevision: effect.wordRevision}));
                    continue;
                }
                // Same spelling and revision, different lanes. A commit or Undo
                // also invalidates a pending search from the previous spelling.
                pending.delete('eow-complete');
                queue(wordRequest(effect), data => [{...decode(data)[0], eowRevision}], respond);
                if (distribs.length) {
                    const result = {type: 'eow-response', eowRevision};
                    queue(wordRequest(effect, true), data => [{...result, data: decode(data)[0].data}],
                        respond, () => respond(result));
                }
            } else if (effect.type === 'complete-words') {
                // RCS supplies a fixed prefix in left_context and no noisy letter observations.
                queue(completionRequest(effect.left, effect.count), data => wordResponse(data, 0), respond);
            }
        }
        if (!client && retryTimer === null) connect();
    };
}
