// A simulated person with one or two switches. They need a moment to find a clock, wait for its next noon, and press a
// little early or late.
export function randomFrom(seed) {
    const uniform = () => {
        seed = (seed + 0x6d2b79f5) | 0;
        let x = Math.imul(seed ^ (seed >>> 15), seed | 1);
        x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
        return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
    return {uniform, normal: () => Math.sqrt(-2 * Math.log(1 - uniform())) * Math.cos(2 * Math.PI * uniform())};
}

export class Person {
    // look: seconds to find a clock. sd: how much the presses vary around noon. late: how late they are on average.
    // lapses: the part of noons that they let pass although they were ready. tap: how long a short press lasts.
    // pressed: how late a real person's presses were, to use in place of sd and late.
    constructor({look = 0.7, sd = 0.12, late = 0.05, lapses = 0, tap = 0.1, pressed = null, seed = 1} = {}) {
        Object.assign(this, {look, sd, late, lapses, tap, pressed, random: randomFrom(seed)});
    }

    // Time to find a clock varies from press to press, and is never under half the usual
    looking(part = 1) { return part * Math.max(this.look / 2, this.look * Math.exp(0.3 * this.random.normal())); }

    off() {
        const {pressed, random} = this;
        return pressed ? pressed[Math.floor(random.uniform() * pressed.length)] : this.late + this.sd * random.normal();
    }

    // When they press for a clock. next: its first noon at or after a moment. part: how much of the usual time they need to
    // find it, under 1 if they were looking at it already.
    press(now, next, part = 1) {
        let noon = next(now + this.looking(part));
        while (this.random.uniform() < this.lapses) noon = next(noon + 0.001);
        return Math.max(now + 0.02, noon + this.off());
    }
}
