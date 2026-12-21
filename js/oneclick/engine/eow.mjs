// One spelling revision owns both searches. Freeze the menu on entry so a
// late response can never change a target the user is already aiming for.
export class EndOfWord {
    revision = 0;
    view = 'typing';
    previous = null;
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

    // Combine evidence only when the two passes align. Keep the raw rows
    // so typing beyond the first length can undo the provisional alignment.
    append(rows, row) {
        if (!this.previous) return [...rows, row];
        this.pass.push(row);
        if (this.pass.length !== this.previous.length) return this.pass;
        return this.pass.map((values, i) => values.map((v, j) => v + this.previous[i][j]));
    }

    restart(rows = null) {
        this.previous = rows;
        this.pass = [];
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

    actions(length, history) {
        return [
            {command: 'undo', label: 'Undo', active: !!(length || history || this.previous)},
            {command: 'back', label: 'Go back', active: true},
            {command: 'settings', label: 'Settings', active: true},
            {command: 'spell-again', label: 'Spell again', active: length > 0}
        ];
    }

    snapshot() {
        return {view: this.view, revision: this.revision, complete_ready: this.complete !== null, source: this.source,
            repeat_length: this.previous?.length ?? 0};
    }
}
