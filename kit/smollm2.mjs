// What is likely to come next after a text, from SmolLM2-135M, a small language model that runs in the browser on the
// graphics card. The text stays on the computer. The first use downloads 118 MB, which the browser keeps.
const RUNTIME = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.bundle.min.mjs';
const MODEL = 'https://huggingface.co/onnx-community/SmolLM2-135M-ONNX/resolve/d0ae6834f1df45e0e95b5fdae95e536f9ca7cd3f';
const WEIGHTS = 'model_q4f16.onnx_data', WEIGHT_BYTES = 117_461_632;
const [LAYERS, HEADS, WIDTH] = [30, 3, 64];
const START = 0; // the token that begins every text
const RECENT = 60; // words of the text to read
const MOST = 300; // words to answer with
const SPACE = 'Ġ'; // as the tokenizer writes it

// A file, from the browser's cache once it has been downloaded
async function read(path, onBytes = () => {}) {
    const url = `${MODEL}/${path}`, cache = await caches.open('smollm2'), saved = await cache.match(url);
    if (saved) return saved;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Can't download SmolLM2 (${response.status})`);
    const parts = [];
    let bytes = 0;
    for await (const part of response.body) {
        parts.push(part);
        onBytes(bytes += part.length);
    }
    const file = new Blob(parts);
    await cache.put(url, new Response(file));
    return new Response(file);
}

// Cuts words into the model's tokens, and knows which tokens are words
export class Tokens {
    // model: from the tokenizer's file, with vocab {token: number} and merges [[left, right], ...], the first to apply first
    constructor({vocab, merges}) {
        this.vocab = vocab;
        this.rank = new Map(merges.map((pair, i) => [(Array.isArray(pair) ? pair : pair.split(' ')).join(' '), i]));
        this.words = Object.entries(vocab).filter(([token]) => /^Ġ[A-Za-z]+$/.test(token))
            .map(([token, id]) => ({id, word: token.slice(1).toLowerCase()}));
    }

    cut(word) {
        const parts = [...word];
        for (;;) {
            let best = -1, least = Infinity;
            for (let i = 0; i + 1 < parts.length; i++) {
                const rank = this.rank.get(`${parts[i]} ${parts[i + 1]}`) ?? Infinity;
                if (rank < least) [best, least] = [i, rank];
            }
            if (best < 0) return parts.map(part => this.vocab[part]);
            parts.splice(best, 2, parts[best] + parts[best + 1]);
        }
    }

    // The tokens of a text's last words
    read(text) {
        const words = text.split(/\s+/).filter(Boolean), recent = words.slice(-RECENT);
        return [START, ...recent.flatMap((word, i) => this.cut(i || words.length > RECENT ? SPACE + word : word))];
    }

    // [[word, chance], ...], the likeliest first, from how likely the model finds each token (logits)
    rate(logits) {
        const chances = new Map(), most = this.words.reduce((top, {id}) => Math.max(top, logits[id]), -Infinity);
        let total = 0;
        for (const {id, word} of this.words) {
            const chance = Math.exp(logits[id] - most);
            total += chance;
            chances.set(word, (chances.get(word) ?? 0) + chance);
        }
        return [...chances].sort(([, a], [, b]) => b - a).slice(0, MOST).map(([word, chance]) => [word, chance / total]);
    }
}

export class SmolLM2 {
    // onProgress gets the part of the download that is done
    constructor(onProgress = () => {}) {
        this.onProgress = onProgress;
        this.known = new Map();
    }

    open() {
        this.opening ??= (async () => {
            const adapter = await navigator.gpu?.requestAdapter();
            if (!adapter?.features.has('shader-f16')) throw new Error("This browser can't run SmolLM2");
            const [ort, tokenizer, graph, weights] = await Promise.all([
                import(RUNTIME),
                read('tokenizer.json').then(file => file.json()),
                read('onnx/model_q4f16.onnx').then(file => file.arrayBuffer()),
                read(`onnx/${WEIGHTS}`, bytes => this.onProgress(bytes / WEIGHT_BYTES)).then(file => file.arrayBuffer()),
            ]);
            const session = await ort.InferenceSession.create(new Uint8Array(graph), {
                executionProviders: ['webgpu'], externalData: [{path: WEIGHTS, data: new Uint8Array(weights)}],
            });
            return {ort, session, tokens: new Tokens(tokenizer.model)};
        })().catch(error => {
            this.opening = null;
            throw error;
        });
        return this.opening;
    }

    // [[word, chance], ...], the likeliest first. It has nothing to say about the first word of a text.
    async after(text) {
        if (!text.trim()) return this.open().then(() => []);
        if (this.known.has(text)) return this.known.get(text);
        const {ort: {Tensor}, session, tokens} = await this.open(), ids = tokens.read(text);
        const nothing = () => new Tensor('float16', new Uint16Array(0), [1, HEADS, 0, WIDTH]);
        const {logits} = await session.run({
            input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
            attention_mask: new Tensor('int64', new BigInt64Array(ids.length).fill(1n), [1, ids.length]),
            ...Object.fromEntries(Array.from({length: LAYERS}, (_, i) => [[`past_key_values.${i}.key`, nothing()], [`past_key_values.${i}.value`, nothing()]]).flat()),
        }, ['logits']);
        const words = tokens.rate(logits.data.subarray(-logits.dims[2]));
        this.known.set(text, words);
        return words;
    }
}
