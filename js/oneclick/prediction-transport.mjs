// Browser-only transport. Response interpretation and placement belong to the engine.
import {createTextSlingerTransport} from './textslinger-transport.mjs?v=trial1';
// Legacy HTTP API used by ?api=legacy.
const LM_SERVER = 'https://api.imagineville.org';
// Each word batch supersedes the ones before it: a slow reply to an earlier press is
// dropped, so it can't replace the words for what has been typed since.
let latestWordRequest = 0;

function executeLegacyEffects(effects, respond, recordLatency, trial) {
    if (!effects.length) return;
    const id = ++latestWordRequest;
    let remaining = effects.filter(effect => effect.spin).length;
    const batchStart = performance.now();
    for (const effect of effects) {
        if (effect.type !== 'predict-words') continue;
        const label = `[QuickClick legacy #${id}]`;
        const {left, numBest, numPrefix, distribs, config} = effect;
        const xhr = new XMLHttpRequest();
        xhr.open('POST', LM_SERVER + '/rec/distrib');
        xhr.setRequestHeader('Content-Type', 'application/json; charset=UTF-8');
        console.log(label, 'left context', JSON.stringify(left));
        const body = JSON.stringify({left, numBest, numPrefix, distribs, config});
        const done = trial?.request({operation: 'words',
            request_id: 'word-' + id + (effect.spin ? '-' + effect.spin.length : ''),
            left_context: left, clicks: distribs?.length ?? null});
        const started = performance.now();
        function spinResult(data) {
            if (id !== latestWordRequest) return;
            if (--remaining === 0) recordLatency(performance.now() - batchStart);
            respond({type: 'prediction-response', data, spin: effect.spin});
        }
        function failed(reason) {
            done?.('failed', performance.now() - started, reason);
            console.error(label, reason);
            if (effect.spin) spinResult({prefix: [], best: []});
        }
        xhr.onerror = () => failed('Network error');
        xhr.onabort = () => failed('Request aborted');
        xhr.onload = () => {
            if (xhr.status < 200 || xhr.status >= 300) return failed('HTTP ' + xhr.status);
            const elapsed = performance.now() - started;
            if (id !== latestWordRequest) return done?.('superseded', elapsed);
            let data;
            try {
                data = JSON.parse(xhr.responseText);
                if (!Array.isArray(data?.prefix) && !Array.isArray(data?.best)) {
                    throw new Error('Invalid prediction response');
                }
            } catch (error) {
                failed(error.message);
                return;
            }
            done?.('accepted', elapsed);
            if (effect.spin) return spinResult(data);
            recordLatency(elapsed);
            console.log(label, 'top word predictions', {
                completions: (data.prefix ?? []).slice(0, 5).map(item => item.text),
                wholeWords: (data.best ?? []).slice(0, 5).map(item => item.text),
            });
            if (effect.eowRevision !== undefined) {
                // Legacy returns a single list of exact-length alternatives.
                const {eowRevision} = effect;
                respond({type: 'eow-response', eowRevision});
                respond({type: 'prediction-response', data, eowRevision});
            } else respond({type: 'prediction-response', data, wordRevision: effect.wordRevision});
        };
        xhr.send(body);
    }
}

export function createPredictionTransport(params, onStatus, onMetrics = () => {}, trial) {
    const legacy = params.get('api') === 'legacy';
    const model = legacy ? 'legacy' : (params.get('model') || 'subword');
    let count = 0, total = 0, maximum = 0;
    onMetrics(model, null, null);

    function recordLatency(ms) {
        count++;
        total += ms;
        maximum = Math.max(maximum, ms);
        onMetrics(model, total / count, maximum);
    }

    if (legacy) return (effects, respond) => executeLegacyEffects(effects, respond, recordLatency, trial);
    return createTextSlingerTransport({model, onStatus, recordLatency, trial});
}
