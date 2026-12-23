// Length zero denotes the mixed search on the original observations. For each
// proposed word length, fold *all* raw timing evidence onto that many slots.
// Keep the absolute log likelihoods so scores remain comparable across lengths.
function fold(rows, length) {
    const slots = rows.slice(0, length).map(row => row.slice());
    for (let j = length; j < rows.length; j++) {
        const slot = slots[j % length];
        for (let k = 0; k < slot.length; k++) slot[k] += rows[j][k];
    }
    return slots;
}

const wordStartSlots = 4;
export const spinDefaults = Object.freeze({
    letterSpeed: 2, wordSpeed: 3, completions: 4, complete: 1, search: 'top2-half',
    letterModel: 'hybrid', letterPhase: 'shuffle', uniformWeight: 0.01,
});
export async function loadSpinUnigrams(model = spinDefaults.letterModel) {
    if (model === 'hybrid') return (await import('./hybrid-words.mjs')).unigrams;
}

export const spinSearches = Object.freeze(['all', 'twice', 'three', 'timing20', 'top2-half', 'top2-16', 'top2-10']);

// Use the spelling revision so changing speed or redrawing never rolls a new
// permutation. Keep the stream independent of any simulated timing noise.
export function shuffleSpinRanks(ranks, seed, revision) {
    // FNV-1a over the session key, then Mulberry32 for the Fisher-Yates draws.
    const key = seed + ':' + revision;
    let state = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) state = Math.imul(state ^ key.charCodeAt(i), 0x01000193);
    function random() {
        state = (state + 0x6d2b79f5) | 0;
        let x = Math.imul(state ^ (state >>> 15), state | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    }
    // Leave rank 1 fixed. Shuffle only within ranks 2–4, 5–8, 9–16 and 17–27.
    for (const [start, end] of [[1, 4], [4, 8], [8, 16], [16, ranks.length]]) {
        for (let i = end - 1; i > start; i--) {
            const j = start + Math.floor(random() * (i - start + 1));
            [ranks[i], ranks[j]] = [ranks[j], ranks[i]];
        }
    }
}

// Integrate an unknown letter under a uniform prior. Comparing the sum
// before and after folding tests whether a repeat fits the press timings.
function logEvidence(rows) {
    return rows.reduce((sum, row) => {
        const peak = Math.max(...row);
        if (peak === -Infinity) return -Infinity;
        const mass = row.reduce((total, value) => total + Math.exp(value - peak), 0);
        return sum + (peak + Math.log(mass / row.length));
    }, 0);
}

function shorterLengths(rows, search) {
    const n = rows.length;
    const limit = {twice: 2, three: 3}[search];
    if (limit || search === 'all') {
        const min = limit ? Math.ceil(n / limit) : 1;
        return Array.from({length: n - min}, (_, i) => i + min);
    }
    const baseline = logEvidence(rows);
    const scores = [];
    for (let length = 1; length < n; length++) {
        scores.push({length, score: logEvidence(fold(rows, length)) - baseline});
    }
    scores.sort((a, b) => b.score - a.score || b.length - a.length);
    // Always send the mixed search. For a two- or three-pass ending,
    // consider that exact period even if it falls outside the top two.
    const cutoff = {'top2-10': -10, 'top2-16': -16, timing20: -20}[search];
    return scores.filter(({length, score}, rank) => {
        if (cutoff !== undefined && (3 * length < n || score < cutoff)) return false;
        return search === 'timing20' || rank < 2 || length * 2 === n || length * 3 === n;
    }).map(item => item.length).sort((a, b) => a - b);
}

function ranked(list) {
    list.sort((a, b) => b.logprob - a.logprob);
    const seen = new Set();
    return list.filter(({text}) => {
        const key = text.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
    });
}

export class Spin {
    revision = 0;
    continuations = [];
    restoreId = null;

    constructor(completions = spinDefaults.completions, complete = spinDefaults.complete, search = spinDefaults.search) {
        if (!spinSearches.includes(search)) throw new RangeError('Invalid spinSearch');
        for (const count of [completions, complete]) {
            if (!Number.isInteger(count) || count < 1 || count > 4) throw new RangeError('Invalid Spin count');
        }
        this.completions = completions;
        this.complete = complete;
        this.search = search;
    }

    begin(rows, restoreWord = null) {
        const revision = ++this.revision;
        this.count = rows.length;
        this.restoreWord = this.count ? null : restoreWord;
        this.restoreId = null;
        this.replies = new Map();
        this.continuations = [];
        // The mixed list covers both length N and longer words.
        this.lengths = [0, ...shorterLengths(rows, this.search)];
        return this.lengths.map(length => ({
            spin: {revision, length}, rows: length ? fold(rows, length) : rows,
        }));
    }

    receive(spin, data) {
        if (spin?.revision !== this.revision) return null;
        const {length} = spin;
        if (!this.lengths.includes(length) || this.replies.has(length)) return null;
        const reply = structuredClone(data);
        // TextSlinger ranks within one request on a common working scale.
        // Restore that request's scale exactly once before merging lengths.
        // Direct engine clients may already supply absolute log scores.
        const scale = reply.removedEventLogScale ?? 0;
        if (!Number.isFinite(scale)) throw new TypeError('Invalid Spin event scale');
        for (const list of [reply.prefix, reply.best]) {
            for (const word of list ?? []) if (Number.isFinite(word.logprob)) word.logprob += scale;
        }
        this.replies.set(length, reply);
        if (this.replies.size !== this.lengths.length) return null;

        const complete = [], partial = [];
        const original = this.replies.get(0);
        for (const {text, logprob} of original.prefix ?? []) {
            if (typeof text === 'string' && text.length > this.count && Number.isFinite(logprob)) {
                partial.push({type: 'prefix', text, logprob, nextIndex: this.count});
            }
        }
        // Iterate in a fixed order so network timing never breaks ties.
        for (const i of [...this.lengths.slice(1), this.count]) {
            if (!i) continue;
            const reply = i === this.count ? original : this.replies.get(i);
            const whole = this.count % i === 0;
            for (const {text, logprob} of reply.best ?? []) {
                if (typeof text !== 'string' || text.length !== i || !Number.isFinite(logprob)) continue;
                if (whole) complete.push({type: 'best', text, logprob});
                else partial.push({type: 'prefix', text, logprob, nextIndex: this.count % i});
            }
        }
        this.continuations = ranked(partial);
        const choices = [
            ...this.continuations.slice(0, this.count ? this.completions : wordStartSlots).map((w, clock_id) => ({...w, clock_id})),
            ...ranked(complete).slice(0, this.complete).map((w, index) => ({...w, clock_id: index + this.completions})),
        ];
        // Only change the displayed row. Blended letter phases still use the model's continuations.
        if (this.restoreWord) {
            const key = this.restoreWord.toLowerCase();
            const existing = choices.find(w => w.text.toLowerCase() === key);
            if (existing) {
                existing.text = this.restoreWord;
                this.restoreId = existing.clock_id;
            } else {
                this.restoreId = wordStartSlots - 1;
                choices.splice(this.restoreId, 1, {type: 'restore', text: this.restoreWord, clock_id: this.restoreId});
            }
        }
        return choices;
    }
}
