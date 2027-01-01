// The lab's keyboards as this site has them. The lab's files stay as they are, and the site gets changed copies: every
// keyboard keeps its text when its page loads again (kit/keep-text.mjs), and a second copy of each guesses with SmolLM2.
const CLIENT = '../js/oneclick/vendor/textslinger/client.mjs', EMPTY = "let typed = '', history = [],";

// Each page has a list of where its modules are, and in it kit/smollm2-client.mjs takes the place of the client of the lab's server
export function withSmolLM2(html) {
    const map = html.match(/(type="importmap">)([^<]+)(<\/script>)/), list = JSON.parse(map?.[2] ?? '{}');
    if (!list.imports?.[CLIENT]) throw new Error(`The page doesn't list ${CLIENT}`);
    list.imports[CLIENT] = '../kit/smollm2-client.mjs';
    return html.replace(map[0], () => `${map[1]}\n${JSON.stringify(list, null, 4)}\n${map[3]}`);
}

// kit/keep-text.mjs has the text ready before the keyboard starts, and then gets the keyboard
export function withText(html) {
    const keyboard = html.match(/<script [^>]*id="\w+-module"[^>]* src="([^"]+)"><\/script>/);
    if (!keyboard) throw new Error('The page has no script with a keyboard');
    return html.replace(keyboard[0], () => `<script type="module" src="../kit/keep-text.mjs"></script>
${keyboard[0]}
<script type="module">
    import {keep} from '../kit/keep-text.mjs';
    import {keyboard} from '${keyboard[1]}';
    keep(keyboard);
</script>`);
}

// QuickClick's engine has no other way to start with a text
export function startingWithText(engine) {
    if (!engine.includes(EMPTY)) throw new Error(`The engine doesn't have ${EMPTY}`);
    return engine.replace(EMPTY, 'let {typed, history} = globalThis.kept ?? {typed: \'\', history: []},');
}

// Nomon asks a server that is off, so it gets the lab's other one, which has other names for a guess and for the space
export function fromLiveServer(model) {
    for (const [name, other] of [['https://nomontomcat.csail.mit.edu/LM/', 'https://api.imagineville.org/'], ['].token', '].text'], ["char_prob_dict[' ']", "char_prob_dict['<sp>']"]]) {
        if (!model.includes(name)) throw new Error(`Nomon's model doesn't have ${name}`);
        model = model.replaceAll(name, other);
    }
    return model;
}

// Nomon stays empty if that server doesn't answer once, so kit/ask-again.mjs asks for it
export function askingAgain(model) {
    const asking = 'import {makeCorsRequest} from "../cors_request.js";';
    if (!model.includes(asking)) throw new Error(`Nomon's model doesn't have ${asking}`);
    return model.replace(asking, "import {ask as makeCorsRequest} from '../../kit/ask-again.mjs';");
}

// Nomon copies the text after every choice, over whatever else someone has copied
export function withoutCopying(keyboard) {
    const copying = 'navigator.clipboard.writeText(this.typed.trim());';
    if (!keyboard.includes(copying)) throw new Error(`Nomon doesn't have ${copying}`);
    return keyboard.replace(copying, '');
}

// Nomon's clocks are as large as its rows are tall. In a tall window, such as a phone's, they and their words would cover
// each other, so they are also at most the size that leaves room for the row with Text to Speech.
export function fittingWidth(widgets) {
    const height = '(this.keygrid.y_positions[0][1] - this.keygrid.y_positions[0][0]) / 7';
    if (!widgets.includes(height)) throw new Error(`Nomon doesn't have ${height}`);
    return widgets.replace(height, `Math.min(${height}, (this.keygrid.x_positions[0][0][1] - this.keygrid.x_positions[0][0][0]) / 17)`);
}

// {where the site has it: [the lab's file, how the copy is made]}
export const COPIES = {
    ...Object.fromEntries(['html/oneclick', 'html/rowcol'].flatMap(page => [
        [`${page}.html`, [`${page}.html`, withText]],
        [`${page}-smollm2.html`, [`${page}.html`, html => withSmolLM2(withText(html))]],
    ])),
    'js/oneclick/engine/session.mjs': ['js/oneclick/engine/session.mjs', startingWithText],
    'js/nomon/lm.js': ['js/nomon/lm.js', model => askingAgain(fromLiveServer(model))],
    'js/nomon/keyboard.js': ['js/nomon/keyboard.js', withoutCopying],
    'js/nomon/widgets.js': ['js/nomon/widgets.js', fittingWidth],
};
