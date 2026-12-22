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

export const spinSearches = Object.freeze(['all', 'twice', 'three', 'timing20', 'top2-half', 'top2-16', 'top2-10']);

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

    constructor(penalty, completions = 2, complete = 2, search = 'all') {
        if (!spinSearches.includes(search)) throw new RangeError('Invalid spinSearch');
        if (!Number.isFinite(penalty) || penalty < 0 || penalty > 1) throw new RangeError('Invalid spinPenalty');
        for (const count of [completions, complete]) {
            if (!Number.isInteger(count) || count < 1 || count > 4) throw new RangeError('Invalid Spin count');
        }
        this.completions = completions;
        this.complete = complete;
        this.penalty = penalty;
        this.search = search;
    }

    begin(rows) {
        const revision = ++this.revision;
        this.count = rows.length;
        this.replies = new Map();
        this.continuations = [];
        // The mixed list covers both length N and longer words.
        this.lengths = this.penalty ? [0, ...shorterLengths(rows, this.search)] : [0];
        return this.lengths.map(length => ({
            spin: {revision, length}, rows: length ? fold(rows, length) : rows,
        }));
    }

    receive(spin, data) {
        if (spin?.revision !== this.revision) return null;
        const {length} = spin;
        if (!this.lengths.includes(length) || this.replies.has(length)) return null;
        this.replies.set(length, structuredClone(data));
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
            const trips = Math.floor((this.count - 1) / i);
            const adjustment = trips ? trips * Math.log(this.penalty) : 0;
            for (const {text, logprob} of reply.best ?? []) {
                if (typeof text !== 'string' || text.length !== i) continue;
                const score = logprob + adjustment;
                if (!Number.isFinite(score)) continue;
                if (whole) complete.push({type: 'best', text, logprob: score});
                else partial.push({type: 'prefix', text, logprob: score, nextIndex: this.count % i});
            }
        }
        this.continuations = ranked(partial);
        return [
            ...this.continuations.slice(0, this.count ? this.completions : 4).map((w, clock_id) => ({...w, clock_id})),
            ...ranked(complete).slice(0, this.complete).map((w, index) => ({...w, clock_id: index + this.completions})),
        ];
    }
}
