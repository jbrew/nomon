// Keeps a record of presses in this browser. Nothing is sent anywhere. The format is in kit/README.md.

const STORE = 'presses';
let opening;

const open = () => opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('nomon', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
});

async function run(mode, action) {
    const transaction = (await open()).transaction(STORE, mode), request = action(transaction.objectStore(STORE));
    transaction.commit(); // so that leaving the page at once doesn't undo it
    return new Promise((resolve, reject) => {
        transaction.oncomplete = () => resolve(request.result);
        transaction.onabort = () => reject(transaction.error);
    });
}

export class Recorder {
    constructor(prototype, settings = {}) {
        this.session = {type: 'session', prototype, began: new Date().toISOString(), ...settings};
        this.count = 0;
    }

    add(type, details) {
        if (!this.count) this.#put(this.session);
        this.#put({type, ...details});
    }

    // Sessions are in order of when they began
    #put(line) {
        const {began, prototype} = this.session, key = [began, prototype, this.count++];
        run('readwrite', store => store.put(line, key));
    }
}

// Every recording in this browser, one after another. A session that was deleted while it went on gets a line that says what it is.
export async function kept() {
    const [keys, lines] = await Promise.all([run('readonly', store => store.getAllKeys()), run('readonly', store => store.getAll())]);
    return lines.flatMap((line, i) => {
        const [began, prototype] = keys[i], isNext = began !== keys[i - 1]?.[0] || prototype !== keys[i - 1]?.[1];
        return isNext && line.type !== 'session' ? [{type: 'session', prototype, began}, line] : [line];
    });
}

export const removeKept = () => run('readwrite', store => store.clear());

// Seconds to a thousandth, which is finer than any screen or switch
export const ms = seconds => seconds === null ? null : Math.round(seconds * 1000) / 1000;
