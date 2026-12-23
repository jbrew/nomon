// Keeps a record of presses in this browser, for the person to download. Nothing is sent anywhere.
// The format is in kit/README.md.

const LIMIT = 20000;

export class Recorder {
    constructor(prototype, settings = {}) {
        this.key = `nomon-presses-${prototype}`;
        this.session = {type: 'session', prototype, began: new Date().toISOString(), ...settings};
        this.lines = JSON.parse(localStorage.getItem(this.key) ?? '[]');
        this.begun = false;
    }

    add(type, details) {
        if (!this.begun) {
            this.begun = true;
            this.lines.push(this.session);
        }
        this.lines.push({type, ...details});
        // The oldest go first
        if (this.lines.length > LIMIT) this.lines.splice(0, this.lines.length - LIMIT);
        localStorage.setItem(this.key, JSON.stringify(this.lines));
    }

    get size() { return this.lines.length; }

    download() {
        const link = document.createElement('a');
        link.href = URL.createObjectURL(new Blob([this.lines.map(line => JSON.stringify(line) + '\n').join('')], {type: 'application/x-ndjson'}));
        link.download = `${this.key}.jsonl`;
        link.click();
        URL.revokeObjectURL(link.href);
    }
}

// Seconds to a thousandth, which is finer than any screen or switch
export const ms = seconds => seconds === null ? null : Math.round(seconds * 1000) / 1000;
