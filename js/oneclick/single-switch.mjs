import {default_rotate_ind, period_li} from './engine/config.mjs';
import {spinDefaults} from './engine/spin.mjs';

function rotations(value, fallback) {
    const text = value?.trim();
    const n = Number(text);
    return /^(?:\d+\.?\d*|\.\d+)$/.test(text) && n > 0 && Number.isFinite(n) ? n : fallback;
}

function speed(value, fallback = default_rotate_ind) {
    const n = Number(value);
    return /^\d+$/.test(value) && n >= 1 && n < period_li.length ? n : fallback;
}

export function switchTiming(params, savedSpeed = default_rotate_ind) {
    const single = params.get('switches') === '1';
    const spin = params.get('layout') === 'spin';
    if (!spin && !single && !params.has('letterSpeed') && !params.has('wordSpeed')) {
        return {letterSpeed: speed(savedSpeed), wordSpeed: speed(savedSpeed)};
    }
    const speeds = {
        letterSpeed: speed(params.get('letterSpeed'), spin ? spinDefaults.letterSpeed : default_rotate_ind),
        wordSpeed: speed(params.get('wordSpeed'), spin ? spinDefaults.wordSpeed : default_rotate_ind),
    };
    if (!single) return speeds;
    if (params.get('mode') === 'hold') {
        const text = params.get('holdMs');
        const ms = Number(text);
        // Browser timers take a signed 32-bit delay in milliseconds.
        return {...speeds, holdMs: /^\d+$/.test(text) && ms > 0 && ms <= 0x7fffffff ? ms : 400};
    }
    const shared = rotations(params.get('rotations'), 1.5);
    return {
        ...speeds,
        letterRotations: rotations(params.get('letterRotations'), shared),
        wordRotations: rotations(params.get('wordRotations'), shared),
    };
}

// Keep the original aim until the gesture is known. A hold fires while the
// key is down. Release still records its duration, without a second action.
export class HoldSwitch {
    constructor(holdMs, select, now = () => performance.now()) {
        this.holdMs = holdMs;
        this.select = select;
        this.now = now;
    }

    start(aim) {
        if (this.press) return;
        const press = this.press = {aim, start: this.now(), gesture: {duration_ms: null}};
        const check = () => {
            if (this.press !== press) return;
            const remaining = this.holdMs - (this.now() - press.start);
            if (remaining > 0) {
                this.timer = setTimeout(check, Math.ceil(remaining));
                return;
            }
            press.gesture.type = 'hold';
            this.select(true, press);
        };
        this.timer = setTimeout(check, this.holdMs);
    }

    release() {
        const press = this.press;
        if (!press) return;
        this.cancel();
        const elapsed = this.now() - press.start;
        press.gesture.duration_ms = elapsed;
        if (press.gesture.type) return;
        // The event loop may have delivered keyup before an overdue timer.
        const held = elapsed >= this.holdMs;
        press.gesture.type = held ? 'hold' : 'tap';
        this.select(held, press);
    }

    cancel() {
        clearTimeout(this.timer);
        this.press = null;
    }
}

// Stop at the first frame that completes the requested number of turns.
// Treat floating-point noise just above an integer as an exact boundary.
export function focusFrames(ticksPerTurn, rotations) {
    const ticks = ticksPerTurn * rotations;
    return Math.max(1, Math.ceil(ticks - Number.EPSILON * ticks));
}

// Count actual clock frames, including on slow devices. A focus change never
// moves a hand or redistributes the clocks in the other group.
export class SwitchFocus {
    constructor(letterRotations, wordRotations = letterRotations) {
        this.letterRotations = letterRotations;
        this.wordRotations = wordRotations;
        this.reset();
    }

    reset(group = 'letters', waiting = false) {
        this.group = group;
        this.frames = 0;
        this.progress = 0;
        this.fade = 0;
        this.waiting = waiting;
    }

    // After a commit, the old menu must not receive a second press.
    get loadingWords() {
        return this.group === 'words' && this.waiting;
    }

    advance(state) {
        if (this.loadingWords) return;
        const turn = state[this.group].num_divs_time;
        const turns = this.group === 'letters' ? this.letterRotations : this.wordRotations;
        const total = focusFrames(turn, turns);
        this.progress = Math.min(1, ++this.frames / total);
        // Both groups crossfade over the active group's final quarter-turn.
        // Never brighten old predictions while waiting for a reply.
        const remaining = Math.max(0, total - this.frames);
        const fadeFrames = Math.min(turn / 4, total);
        const canSwitch = this.group === 'words' || state.word_response_complete;
        this.fade = canSwitch ? Math.max(0, 1 - remaining / fadeFrames) : 0;
        if (remaining > 0) return;
        if (canSwitch) this.reset(this.group === 'words' ? 'letters' : 'words');
        else this.waiting = true;
    }
}
