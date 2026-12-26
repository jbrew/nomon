// Keeps what was typed with one of the lab's keyboards for the next time its page loads, which is also what a change of its
// settings does. scripts/lab-pages.mjs puts this on their pages.
const {id} = document.querySelector('script[id$=-module]'), key = `written with ${id}`;
const typed = sessionStorage[key] ?? '', words = typed.match(/\S+\s*/g) ?? [];
const history = words.map((_, i) => words.slice(0, i).join('')); // for Undo, which takes back a word at a time
globalThis.kept = {typed, history}; // QuickClick starts from it

export function keep(keyboard) {
    // Row and column scanning gets it once it has started
    if (id === 'rowcol-module' && typed) {
        Object.assign(keyboard, {
            typed, typed_versions: [...history, typed],
            last_add_li: [0, ...words.map(({length}) => length)], old_context_li: ['', ...words.map(() => '')],
        });
        keyboard.update_context();
        keyboard.textbox.draw_text(typed);
        if (!keyboard.emoji_keyboard) keyboard.refresh_words();
    }
    addEventListener('pagehide', () => {sessionStorage[key] = keyboard.typed;});
}
