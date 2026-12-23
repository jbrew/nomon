import {key_chars as alphabet} from './keyboard-config.mjs';

// Keep some weight on letters missing from the finite word list.
const fallbackWeight = 0.10;

// Common rotations in 40 ms ticks. The Bonaker letter-acquisition model
// was fitted at speed 2 only (123 ticks per turn). Preserve every pairwise gap.
const bonakerShifts = {start: 85, continuing: 80, repeat: 96};

// Joint fit at word speed 5 (91 ticks). Each row moves as a unit. Index
// by active count because More, the literal and the commands share the row.
const bonakerWordShifts = {
    mainStart: {4: 22}, mainWord: {2: 44, 3: 29, 4: 90},
    choiceStart: {4: 32}, choiceWord: {1: 84, 2: 84, 3: 38, 4: 78},
    actionStart: {3: 85}, actionWord: {4: 16}
};

// Condition on another letter being needed. The ranked list already
// accounts for the committed context and all the noisy presses so far.
export function nextLetterScores(candidates, position, localScores) {
    const fallback = localScores ?? alphabet.map(() => 0);
    const mass = alphabet.map(() => 0);
    let maxLog, total = 0;
    for (const {text, logprob, nextIndex = position} of candidates) {
        const id = alphabet.indexOf(text.charAt(nextIndex).toLowerCase());
        if (id < 0 || !Number.isFinite(logprob)) continue;
        // The list is ranked. Scale by the best usable continuation so
        // even very small joint likelihoods can be summed safely.
        maxLog ??= logprob;
        const weight = Math.exp(logprob - maxLog);
        mass[id] += weight;
        total += weight;
    }
    if (!total) return fallback;

    const maxFallback = Math.max(...fallback);
    const weights = fallback.map(score => Math.exp(score - maxFallback));
    const sum = weights.reduce((a, b) => a + b, 0);
    return mass.map((value, i) => Math.log(
        (1 - fallbackWeight) * value / total + fallbackWeight * weights[i] / sum));
}

// One spelling revision owns both searches. Freeze the menu on entry so a
// late response can never change a target the user is already aiming for.
export class EndOfWord {
    revision = 0;
    view = 'typing';
    previous = null;
    repeatLength = 0;
    mixed = [];
    display = [];
    complete = null;

    begin(letters) {
        this.revision++;
        this.complete = letters ? null : [];
        this.source = letters ? 'pending' : 'next-words';
        this.mixed = [];
        this.display = [];
        this.view = 'typing';
    }

    receive(words, source) {
        this.complete = words;
        this.source = source;
    }

    letterShift(length, speed, policy) {
        if (policy !== 'bonaker' || speed !== 2) return 0;
        if (this.previous) return bonakerShifts.repeat;
        return length ? bonakerShifts.continuing : bonakerShifts.start;
    }

    wordShift(row, length, count, ticks, policy) {
        if (policy !== 'bonaker' || ticks !== 91) return 0;
        return bonakerWordShifts[row + (length ? 'Word' : 'Start')][count] ?? 0;
    }

    // Align by position provisionally. An extra press makes every earlier
    // pairing uncertain, so restore the whole current pass at once.
    append(rows, row) {
        if (!this.previous) return [...rows, row];
        this.rawPass.push(row);
        const earlier = this.previous[rows.length];
        if (!earlier) {
            this.previous = null;
            return this.rawPass;
        }
        return [...rows, row.map((value, i) => value + earlier[i])];
    }

    restart(rows = null) {
        this.previous = rows;
        this.repeatLength = rows?.length ?? 0;
        this.rawPass = [];
    }

    open() {
        this.view = this.complete === null ? 'waiting' : 'menu';
    }

    // The mixed list contains both predictions and completions. Only use
    // its exact-length entries to fill vacancies after a complete search.
    alternatives(literal) {
        if (!literal) return this.display.slice(3, 7);
        const used = new Set([literal.text, ...this.mixed.slice(0, 3).map(w => w.text.toLowerCase())]);
        const result = [];
        for (const word of [...this.complete, ...this.mixed]) {
            const key = word.text.toLowerCase();
            if (word.type !== 'best' || used.has(key)) continue;
            used.add(key);
            result.push(word);
            if (result.length === 3) break;
        }
        return result;
    }

    actions(length, undoHint) {
        const undoLabel = length || this.previous ? 'Clear spelling'
            : undoHint ? 'Undo “' + undoHint.text + '”' : 'Undo';
        return [
            {command: 'undo', label: undoLabel, active: !!undoHint},
            {command: 'back', label: 'Go back', active: true},
            {command: 'settings', label: 'Settings', active: true},
            {command: 'spell-again', label: 'Spell again', active: length > 0}
        ];
    }

    snapshot() {
        const preview = this.view === 'typing' && this.source === 'next-words'
            ? this.alternatives(null).map(word => word.text) : [];
        return {view: this.view, revision: this.revision, complete_ready: this.complete !== null, source: this.source,
            repeat_length: this.repeatLength, more_preview: preview};
    }
}
