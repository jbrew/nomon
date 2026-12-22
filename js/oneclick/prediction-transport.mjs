// Browser-only transport. Response interpretation and placement belong to the engine.
import {createTextSlingerTransport} from './textslinger-transport.mjs?v=trial1';
// Legacy HTTP API used by ?api=legacy.
const LM_SERVER = 'https://api.imagineville.org';
// Each word batch supersedes the ones before it: a slow reply to an earlier press is
// dropped, so it can't replace the words for what has been typed since.
let latestWordRequest = 0;

// Keith's server names each character "text" and the space "<sp>"; the engine reads "token" and " ", as
// MIT's server sent them. The scores pass through unchanged.
function asTokens(data) {
    const results = (data && data.results || []).map(item => ({
        token: item.token ?? (item.text === '<sp>' ? ' ' : item.text), logProb: item.logProb}));
    return {...data, results};
}

function executeLegacyEffects(effects, respond, recordLatency, trial) {
    const batch = effects.some(e => e.type === 'predict-words') ? ++latestWordRequest : null;
    // Legacy provides both lists in one response for the original spelling.
    const original = effects.find(e => e.spin?.length === 0);
    const count = original?.distribs.length;
    let remaining = count || 1;
    const batchStart = performance.now();
    for (const effect of effects) {
        if (count && effect === original) continue;
        const words = effect.type === 'predict-words';
        if (!words && effect.type !== 'predict-characters') continue;
        const id = words ? batch : effect.index;
        const label = `[QuickClick legacy #${id}]`;
        const {left, numBest, numPrefix, distribs, config} = effect;
        const xhr = new XMLHttpRequest();
        if (words) {
            xhr.open('POST', LM_SERVER + '/rec/distrib');
            xhr.setRequestHeader('Content-Type', 'application/json; charset=UTF-8');
            console.log(label, 'left context', JSON.stringify(left));
        } else {
            xhr.open('GET', LM_SERVER + '/character/predict?' + new URLSearchParams({left}));
        }
        const body = words ? JSON.stringify({left, numBest, numPrefix, distribs, config}) : null;
        const done = trial?.request({operation: words ? 'words' : 'characters',
            request_id: (words ? 'word-' : 'character-') + id + (effect.spin ? '-' + effect.spin.length : ''),
            left_context: left, clicks: distribs?.length ?? null});
        const started = performance.now();
        function spinResult(data) {
            if (id !== latestWordRequest) return;
            if (--remaining === 0) recordLatency(performance.now() - batchStart);
            respond({type: 'prediction-response', data, spin: effect.spin});
            if (count && effect.spin.length === count) {
                respond({type: 'prediction-response', data, spin: original.spin});
            }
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
            if (words && id !== latestWordRequest) return done?.('superseded', elapsed);
            let data;
            try {
                data = JSON.parse(xhr.responseText);
                if (words ? !Array.isArray(data?.prefix) && !Array.isArray(data?.best) : !Array.isArray(data?.results)) {
                    throw new Error('Invalid prediction response');
                }
            } catch (error) {
                failed(error.message);
                return;
            }
            done?.('accepted', elapsed);
            if (effect.spin) return spinResult(data);
            if (words) {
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
                } else respond({type: 'prediction-response', data});
            } else {
                respond({type: 'character-response', index: effect.index, data: asTokens(data)});
            }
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
