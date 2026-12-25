// How likely each word is to come next after a text, from SmolLM2-135M, a small language model that runs in the browser on
// the graphics card. The text stays on the computer. The first use downloads 118 MB, which the browser keeps.
import {alphabet} from '../js/oneclick/engine/letter-tables.mjs';

const RUNTIME = 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.webgpu.bundle.min.mjs';
const MODEL = 'https://huggingface.co/onnx-community/SmolLM2-135M-ONNX/resolve/d0ae6834f1df45e0e95b5fdae95e536f9ca7cd3f';
const WEIGHTS = 'model_q4f16.onnx_data', WEIGHT_BYTES = 117_461_632;
const [LAYERS, HEADS, WIDTH] = [30, 3, 64];
const START = 0; // the token that begins every text
const OPENING = ['"', 'What', 'Ġdo', 'Ġyou', 'Ġwant', '?"', 'Ġ"']; // read before the text, so that the model expects someone to speak
const RECENT = 60; // words of the text to read
const MOST = 300; // words in a list of the likeliest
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

const capital = word => word[0].toUpperCase() + word.slice(1);

// A text in small letters, with the capitals that the model expects
export const capitals = text => text && capital(text).replace(/(?<![^\s])i(?=$|[\s'])/g, 'I');

// The words of the trie from compileUnigrams, and how common each is
export function listWords(layers) {
    const words = [], common = [];
    let before = [''];
    layers.forEach(({parent, letter, mass}, depth) => {
        const here = Array.from(parent, (up, i) => before[up] + alphabet[letter[i]]), end = Float64Array.from(mass);
        layers[depth + 1]?.parent.forEach((up, i) => {end[up] -= layers[depth + 1].mass[i];});
        // What is left after subtracting longer words is rounding error unless a word ends here
        here.forEach((word, i) => {if (end[i] > mass[i] * 1e-9) {words.push(word); common.push(end[i]);}});
        before = here;
    });
    return {words, common: Float64Array.from(common)};
}

// Cuts words into the model's tokens
export class Tokens {
    // model: from the tokenizer's file, with vocab {token: number} and merges, the first to apply first
    constructor({vocab, merges}) {
        this.vocab = vocab;
        this.rank = new Map(merges.map((pair, i) => [Array.isArray(pair) ? pair.join(' ') : pair, i]));
    }

    cut(word) {
        if (this.vocab[word] !== undefined) return [this.vocab[word]];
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
        return recent.flatMap((word, i) => this.cut(i || words.length > RECENT ? SPACE + word : word));
    }
}

// The chance of each word, from the chance of the token it begins with. Words that begin with the same token share its
// chance by how common they are. A word counts with a capital and without.
export class Rater {
    // before: what the tokenizer writes in front of the word, a space or nothing
    constructor(tokens, {words, common}, before) {
        this.common = common;
        this.firsts = [word => word, capital].map(form => Int32Array.from(words, word => tokens.cut(before + form(word))[0]));
        const [small, large] = this.firsts, totals = this.totals = new Map();
        words.forEach((_, i) => {
            for (const id of new Set([small[i], large[i]])) totals.set(id, (totals.get(id) ?? 0) + common[i]);
        });
    }

    // logits: how likely the model finds each token
    rate(logits) {
        const {common, firsts: [small, large], totals} = this, share = new Float64Array(logits.length);
        let most = -Infinity, sum = 0;
        for (const id of totals.keys()) most = Math.max(most, logits[id]);
        for (const [id, total] of totals) share[id] = Math.exp(logits[id] - most) / total;
        const chances = Float64Array.from(common, (c, i) => c * (share[small[i]] + (large[i] === small[i] ? 0 : share[large[i]])));
        for (const chance of chances) sum += chance;
        return chances.map(chance => chance / sum);
    }
}

export class SmolLM2 {
    // layers: the trie from compileUnigrams, which has the words to choose from. onProgress gets the part of the download
    // that is done.
    constructor(layers, onProgress = () => {}) {
        this.list = listWords(layers);
        this.onProgress = onProgress;
        this.known = new Map(); // answers, as promises
        this.running = Promise.resolve();
    }

    get words() { return this.list.words; }
    get common() { return this.list.common; } // how common each word is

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
            const tokens = new Tokens(tokenizer.model);
            return {ort, session, tokens, first: new Rater(tokens, this.list, ''), next: new Rater(tokens, this.list, SPACE)};
        })().catch(error => {
            this.opening = null;
            throw error;
        });
        return this.opening;
    }

    // The chance of each of this.words, after a text of whole words
    chances(text) {
        const left = text.trim();
        if (!this.known.has(left)) {
            // One at a time, because two at once stop the page
            const answer = this.running.then(() => this.run(left));
            this.running = answer.catch(() => {});
            this.known.set(left, answer.catch(error => {
                this.known.delete(left);
                throw error;
            }));
        }
        return this.known.get(left);
    }

    async run(left) {
        const {ort: {Tensor}, session, tokens, first, next} = await this.open();
        const ids = [START, ...OPENING.map(token => tokens.vocab[token]), ...tokens.read(capitals(left))];
        const nothing = () => new Tensor('float16', new Uint16Array(0), [1, HEADS, 0, WIDTH]);
        const {logits} = await session.run({
            input_ids: new Tensor('int64', BigInt64Array.from(ids, BigInt), [1, ids.length]),
            attention_mask: new Tensor('int64', new BigInt64Array(ids.length).fill(1n), [1, ids.length]),
            ...Object.fromEntries(Array.from({length: LAYERS}, (_, i) => [[`past_key_values.${i}.key`, nothing()], [`past_key_values.${i}.value`, nothing()]]).flat()),
        }, ['logits']);
        return (left ? next : first).rate(logits.data.subarray(-logits.dims[2]));
    }

    // [[word, chance], ...], the likeliest first
    async after(text) {
        const chances = await this.chances(text);
        const order = Array.from(chances.keys()).sort((a, b) => chances[b] - chances[a]);
        return order.slice(0, MOST).map(i => [this.words[i], chances[i]]);
    }
}
