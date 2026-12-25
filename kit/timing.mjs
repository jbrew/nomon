// When each clock's hand reaches noon, and what a press at a given moment says about which clock was meant.
// All times are in seconds.
import {SpacedArray} from '../js/oneclick/engine/math.mjs';
import {shuffleLetterRanks} from '../js/oneclick/engine/letter-model.mjs';
import {ideal_wait_s} from '../js/oneclick/engine/config.mjs';

// How far a press at `time` is from the nearest noon of a clock that is at noon at `noon`, from -period/2 to period/2.
export function lateness(time, noon, period) {
    const turns = (time - noon) / period;
    return (turns - Math.round(turns)) * period;
}

// A person's timing: how late they press on average, and how much it varies. Learns from presses whose clock is known.
export class Timing {
    constructor({mean = 0.03, sd = 0.12, weight = 6, stray = 0.02} = {}) {
        Object.assign(this, {mean, variance: sd * sd, weight, stray, count: 0});
    }

    get sd() { return Math.sqrt(this.variance); }

    learn(late) {
        this.count++;
        const rate = 1 / Math.min(this.weight + this.count, 60), off = late - this.mean;
        this.mean += rate * off;
        this.variance = Math.max(0.03 ** 2, (1 - rate) * (this.variance + rate * off * off));
    }

    // The chance of a press this late, up to a constant. A few presses are strays that say nothing.
    fit(late, period) {
        const z2 = (late - this.mean) ** 2 / this.variance;
        return (1 - this.stray) * Math.exp(-z2 / 2) / Math.sqrt(2 * Math.PI * this.variance) + this.stray / period;
    }
}

const byChance = chances => chances.map((_, i) => i).sort((a, b) => chances[b] - chances[a]);

// Ways to place the clocks. Each takes the chance of each choice and returns how long after now each reaches noon.
export const orders = {
    // QuickClick's: the likeliest is half a turn from noon, and likely letters are as far apart as they can be.
    // Letters of similar rank trade places, as `turn` says, so that nobody learns a wrong pattern.
    spread(chances, {period, turn = 0, seed = 0}) {
        const ranked = byChance(chances), bins = Math.round(period / ideal_wait_s), noon = [];
        if (ranked.length === 27) shuffleLetterRanks(ranked, seed, turn);
        const phases = new SpacedArray(bins).arr;
        ranked.forEach((id, rank) => {noon[id] = ((1.5 - phases[rank] / bins) % 1) * period;});
        return noon;
    },

    // The likeliest first, starting `lead` from now. Between two likely letters comes an unlikely one, so that
    // two clocks that are close in time are never equally likely.
    soonest(chances, {period, lead}) {
        const ranked = byChance(chances), n = ranked.length, half = Math.ceil(n / 2), noon = [];
        ranked.forEach((id, rank) => {
            const place = rank < half ? 2 * rank : 2 * (rank - half) + 1;
            noon[id] = lead + place / n * period;
        });
        return noon;
    },

    // As soon as they can be without being mistaken for each other. A clock goes where it costs the least: the wait for
    // it, and the bits that a press loses because other likely clocks are near. `sd` is how much this person's presses
    // vary, and `worth` how many seconds of waiting a bit is worth.
    balanced(chances, {period, lead, sd, worth = CAREFUL * worthOf(sd, lead)}) {
        const step = Math.min(sd / 2, period / 60), bins = Math.round(period / step), reach = Math.min(Math.floor((bins - 1) / 2), Math.ceil(3 * sd / step));
        const bell = Array.from({length: 2 * reach + 1}, (_, k) => Math.exp(-(((k - reach) * step / sd) ** 2) / 2));
        const area = bell.reduce((sum, x) => sum + x, 0), total = chances.reduce((sum, p) => sum + p, 0);
        const ranked = byChance(chances), place = [], crowd = new Float64Array(bins); // the chance of a press at each moment
        const add = (id, bin, sign) => bell.forEach((x, k) => {crowd[(bin + k - reach + bins) % bins] += sign * chances[id] / total * x / area;});
        const best = id => {
            const p = chances[id] / total, own = bell.map(x => p * x / area);
            const alone = own.reduce((sum, x) => sum + bitsOf(x), 0), before = crowd.map(bitsOf);
            let least = Infinity, at = 0;
            for (let bin = 0; bin < bins; bin++) {
                let lost = -alone;
                for (let k = 0; k <= 2 * reach; k++) {
                    const moment = (bin + k - reach + bins) % bins;
                    lost += bitsOf(crowd[moment] + own[k]) - before[moment];
                }
                const cost = p * bin * step + worth * lost;
                if (cost < least) [least, at] = [cost, bin];
            }
            return at;
        };
        for (let sweep = 0; sweep < SWEEPS; sweep++) for (const id of ranked) {
            if (sweep) add(id, place[id], -1);
            place[id] = best(id);
            add(id, place[id], 1);
        }
        return place.map(bin => lead + bin * step);
    },
};

const SWEEPS = 4; // of moving each clock to its best place among the others
const CAREFUL = 1.5; // a wrong letter costs more than its bits, and with this the fewest words are wrong without being slower
const bitsOf = p => p > 1e-12 ? p * Math.log2(p) : 0;

// The seconds that a bit takes someone whose presses vary by `sd` and who takes `lead` to find a clock, at the fastest
// that presses can say anything. They do when the chance of a press falls exponentially from `lead` on, by `mean` seconds
// on average, where ln(mean / (sd √(2π))) = 1/2 + lead / mean.
export function worthOf(sd, lead) {
    let mean = lead;
    for (let i = 0; i < 30; i++) mean = (mean + sd * Math.sqrt(2 * Math.PI) * Math.exp(0.5 + lead / mean)) / 2;
    return mean * Math.LN2;
}

// Clocks that reach noon one after another, `gap` apart, for presses in a rhythm. The others take their turns afterwards,
// at least a gap away from both ends, so that they never win a press that was close. Returns seconds after the first
// one's noon, in the order given: first those in the row, then the others.
export function inARow(count, others, {gap, period}) {
    const last = (count - 1) * gap, room = period - last - 2 * gap;
    if (room < 0) throw new Error(`${count} clocks ${gap} s apart don't fit in a turn of ${period} s`);
    return [
        ...Array.from({length: count}, (_, i) => i * gap),
        ...Array.from({length: others}, (_, i) => last + gap + room * (i + 0.5) / others),
    ];
}

// How soon after a press the first clock may reach noon for this person. A clock they had to let pass once, because
// it came too soon, raises it; one they caught lowers it a little. It settles where about one in ten is missed.
export class Lead {
    constructor(seconds = 0.8) { this.seconds = seconds; }

    // waited: from one press to the next. due: when the wanted clock first reached noon.
    learn(waited, due, period) {
        if (waited > due + period / 2) this.seconds = Math.min(2.5, this.seconds + 0.09);
        else this.seconds = Math.max(0.3, this.seconds - 0.01);
    }
}
