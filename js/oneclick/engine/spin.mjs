// Length zero denotes the ordinary, still unfinished first pass. For each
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

    constructor(penalty) {
        if (!Number.isFinite(penalty) || penalty < 0 || penalty > 1) throw new RangeError('Invalid spinPenalty');
        this.penalty = penalty;
    }

    begin(rows) {
        const revision = ++this.revision;
        this.count = rows.length;
        this.replies = new Map();
        this.continuations = [];
        return Array.from({length: rows.length + 1}, (_, length) => ({
            spin: {revision, length}, rows: length ? fold(rows, length) : rows,
        }));
    }

    receive(spin, data) {
        if (spin?.revision !== this.revision) return null;
        const {length} = spin;
        if (!Number.isInteger(length) || length < 0 || length > this.count || this.replies.has(length)) return null;
        this.replies.set(length, structuredClone(data));
        if (this.replies.size !== this.count + 1) return null;

        const complete = [], partial = [];
        // Iterate in a fixed order so network timing never breaks ties.
        for (let i = 0; i <= this.count; i++) {
            const reply = this.replies.get(i);
            const options = i ? reply.best : reply.prefix;
            const whole = i > 0 && this.count % i === 0;
            // The press *after* a full pass is the first press of a new trip.
            const trips = i ? Math.floor((this.count - 1) / i) : 0;
            const adjustment = trips ? trips * Math.log(this.penalty) : 0;
            for (const {text, logprob} of options ?? []) {
                if (typeof text !== 'string' || (i ? text.length !== i : text.length <= this.count)) continue;
                const score = logprob + adjustment;
                if (!Number.isFinite(score)) continue;
                if (whole) complete.push({type: 'best', text, logprob: score});
                else partial.push({type: 'prefix', text, logprob: score, nextIndex: i ? this.count % i : this.count});
            }
        }
        this.continuations = ranked(partial);
        return [
            ...this.continuations.slice(0, this.count ? 2 : 4).map((w, clock_id) => ({...w, clock_id})),
            ...ranked(complete).slice(0, 2).map((w, index) => ({...w, clock_id: index + 2})),
        ];
    }
}
