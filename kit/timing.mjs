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
};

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
