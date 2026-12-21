// One spelling revision owns both searches. Freeze the menu on entry so a
// late response can never change a target the user is already aiming for.
export class EndOfWord {
    revision = 0;
    view = 'typing';
    previous = null;
    repeatLength = 0;
    mixed = [];
    complete = null;

    begin(letters) {
        this.revision++;
        this.complete = letters ? null : [];
        this.source = letters ? 'pending' : 'next-words';
        this.mixed = [];
        this.view = 'typing';
    }

    receive(words, source) {
        this.complete = words;
        this.source = source;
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
        if (!literal) return this.mixed.slice(3, 7);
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
