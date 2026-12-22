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
    const shared = rotations(params.get('rotations'), 1.5);
    return {
        ...speeds,
        letterRotations: rotations(params.get('letterRotations'), shared),
        wordRotations: rotations(params.get('wordRotations'), shared),
    };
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
