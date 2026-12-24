// One policy per reference word. Both drivers execute real keyboard actions and
// supply the resulting snapshot, including any unintended selection.
import {CLOCK_IDS as I} from '../js/oneclick/engine/index.mjs';

export const DEFAULT_RETRIES = 2;
export const RETRY_POLICY = 'letter-bearing-passes';

// A nonterminating correction has no valid entry rate. Keep it distinct
// from both an ordinary word error and a failure of the simulation code.
export class UnresolvedWordError extends Error {}

export class WordPolicy {
    spellings = 0;
    spins = 0;
    undos = 0;
    pendingUndos = 0;
    accidentalMenu = false;
    deleted = [];
    committed = '';
    draws = new Map();
    presses = 0;

    constructor(target, maxRetries = DEFAULT_RETRIES) {
        if (!Number.isSafeInteger(maxRetries) || maxRetries < 0) throw new RangeError('Invalid retry limit');
        this.target = target;
        this.maxSpellings = 1 + maxRetries;
    }

    get retries() { return Math.max(0, this.spellings - 1); }
    get current() { return this.deleted.at(-1) ?? this; }

    // Choose once per physical press. Only the first letter of a pass
    // consumes budget, including when Spin wraps without clearing the input.
    next(state) {
        // Surface a stuck run as a simulation error, never as a completed word.
        if (++this.presses > 150 + this.maxSpellings * (this.target.length + 2)) {
            throw new UnresolvedWordError(`Unresolved target ${this.target} after ${this.presses - 1} presses`);
        }
        const {role, id, group = 'words'} = this.choose(state);
        if (!state[group].clocks[id]?.active) throw new Error(`Inactive ${role} clock for ${this.target}`);
        const current = this.current;
        const position = state.observations.length % current.target.length;
        if (role === 'letter' && position === 0) {
            if (state.observations.length) this.spins++;
            current.spellings++;
        }

        // Keep the first draw paired across layouts. Repeating the same
        // command must sample fresh noise even within one spelling attempt.
        const attempt = this.retries;
        const selection = role === 'letter' ? position : role === 'restore' ? 'restore'
            : state.eow?.view === 'menu' ? 'menu-' + role : this.pendingUndos ? 'corrective-undo' : 'enter';
        const key = current === this || role === 'restore' ? selection : 'repair-' + selection;
        const index = attempt + '/' + key;
        const occurrence = this.draws.get(index) ?? 0;
        this.draws.set(index, occurrence + 1);
        return {role, group, id, attempt, draw: occurrence ? key + '-' + occurrence : key,
            ...(current !== this && {restoring: current.target})};
    }

    choose(s) {
        const menu = s.eow?.view === 'menu';
        const n = s.observations.length;
        const {target, spellings} = this.current;
        const canSpell = spellings < this.maxSpellings;
        const action = (role, id) => ({role, id, group: 'letters'});
        if (this.pendingUndos) {
            if (menu) return action('undo-commit', 0);
            return s.eow ? {role: 'open-undo', id: I.command} : {role: 'undo-commit', id: I.undo};
        }
        if (menu && this.accidentalMenu) return action('go-back', 1);
        const match = s.words.clocks.find(c => c.active && c.id <= I.literal && c.label === target);
        if (this.deleted.length && match && match.id === (s.restore_id ?? s.spin?.restore_id)) {
            return {role: 'restore', id: match.id};
        }
        if (match) return {role: match.id === I.literal ? 'literal' : menu ? 'menu-word' : 'choose', id: match.id};
        const best = s.best_words[0];
        if (menu) {
            if (canSpell) return action('spell-again', 3);
            return {role: 'fallback', id: best?.clock_id ?? I.literal};
        }
        if (s.eow?.more_preview?.includes(target)) return {role: 'open-preview', id: I.command};
        const position = n % target.length;
        if (n < target.length || (s.spin && (position || canSpell))) {
            const letter = s.letters.clocks.find(c => c.label === target[position]);
            return action('letter', letter.id);
        }
        if (s.eow) return {role: 'open-complete', id: I.command};
        if (!s.spin && canSpell) return {role: 'retry', id: I.undo};
        if (best) return {role: 'fallback', id: best.clock_id ?? I.best};
        return {role: 'fallback', id: s.spin ? s.valid_word_indices.find(i => i !== I.undo) ?? I.undo : I.literal};
    }

    // Return true only when this reference word is finished.
    accept(before, after, action) {
        if (action.role === 'letter') return false;
        const {id, command} = after.last_selection;
        const menu = action.group === 'letters';
        this.accidentalMenu = !menu && id === I.command && id !== action.id;
        const exhausted = this.current.spellings >= this.maxSpellings;
        if (id === I.undo || command === 'undo') {
            this.undos++;
            if (this.pendingUndos) {
                this.pendingUndos--;
                return false;
            }
            if (after.typed.length < before.typed.length) {
                // Another misclick can undo the word before this one too.
                // Repair each deletion in text order before resuming.
                this.deleted.push({target: before.typed.slice(after.typed.length).trim(), spellings: 0});
                return false;
            }
        }
        const word = after.typed.slice(before.typed.length).trim();
        if (word) {
            // Even a correct word is extra if selected while aiming for Undo.
            if (this.pendingUndos || (word !== this.current.target && !exhausted)) {
                this.pendingUndos++;
                return false;
            }
        } else {
            // Commands only finish a word if they clear the final allowed
            // spelling without a commit. Score that case as an omission.
            if (!exhausted || !before.observations.length || after.observations.length) return false;
        }
        if (this.deleted.pop()) return false;
        this.committed = word;
        return true;
    }
}
