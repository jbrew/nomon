// A keyboard for one switch or two. With two, one is for letters and the other for words. With one, a short press
// is a letter, and a long one is a word, chosen by letting go. Two quick taps for letters can take back what was written.
import {period_li} from '../../js/oneclick/engine/config.mjs';
import {WordGuesser, alphabet} from '../../kit/words.mjs';
import {Typer, UNDO} from '../../kit/typer.mjs';
import {Clock} from '../../kit/clock.mjs';
import {listen, now, showKey} from '../../kit/switches.mjs';
import {Recorder, ms} from '../../kit/record.mjs';
import {RestMenu} from '../../kit/menu.mjs';
import {choice, speedSetting} from '../../kit/settings.mjs';
import {NextWords} from '../../kit/context.mjs';
import {SmolLM2} from '../../kit/smollm2.mjs';

const LONG = 0.35, AFTER_DOUBLE = 0.15; // how long after a second tap could come the first letter clock reaches noon
const WORDS_FASTER = 3; // steps of speed from the letter clocks to the word clocks

const $ = id => document.getElementById(id), main = document.querySelector('main');
const [wordKey, letterKey] = document.querySelectorAll('.key');
const {unigrams} = await import('../../js/oneclick/engine/hybrid-words.mjs');
const typer = new Typer(new WordGuesser(unigrams), {onWord: lookAhead});
const letters = [...alphabet].map(label => new Clock($('letters'), {label}));
let switches, model, within; // within: the longest double tap in seconds, or null
let recorder, words = [], pressed = null, tapped = null; // when the last letter was pressed, if nothing came after it
let isFresh = true; // nobody has pressed since the model was chosen
let stopListening = () => {};

const PREDICTORS = {
    textslinger: () => new NextWords(),
    smollm2: () => new SmolLM2(unigrams, done => {if (model === 'smollm2') $('trouble').textContent = `Downloading SmolLM2, ${Math.round(100 * done)}%`;}),
};
const predictors = {};

async function lookAhead(text) {
    const asked = model;
    if (asked === 'list') return;
    let next = null, trouble = '';
    try {
        next = await (predictors[asked] ??= PREDICTORS[asked]()).after(text);
    } catch (error) {
        trouble = asked === 'smollm2' ? error.message : 'No answer from TextSlinger';
        console.error(error);
    }
    if (asked !== model) return;
    $('trouble').textContent = trouble;
    if (!next || typer.text !== text) return;
    typer.expect(next, now());
    if (isFresh) typer.place(now());
    showWords();
}

function showWords() {
    words = typer.choices.map(({text, kind}) => {
        const clock = new Clock($('words'), {label: kind === UNDO ? `⌫ ${text}` : text, kind: 'word', beside: true});
        clock.el.classList.add(kind);
        return clock;
    });
    $('words').replaceChildren(wordKey, ...words.map(({el}) => el));
    if (!isTyping()) {
        $('written').textContent = typer.text;
        $('text').scrollTop = $('text').scrollHeight;
    }
    document.querySelector('.guess').textContent = !isTyping() && typer.presses.length ? typer.choices[0]?.text ?? '' : '';
}

const isTyping = () => document.activeElement === $('written');

// Clicking in the text and typing goes anywhere at once. The clocks and guesses follow each letter.
function type(text) {
    tapped = null;
    typer.type(text, now());
    recorder.add('typed', {at: ms(now()), letters: typer.presses.length});
    showWords();
}

$('written').oninput = () => type($('written').textContent);
$('written').onkeydown = e => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    $('written').blur();
};
// The last word that was typed is done
$('written').onblur = () => {
    rest.close();
    if ($('written').textContent !== typer.text) type(`${$('written').textContent} `);
};
$('text').onclick = e => {
    if (e.target === $('written')) return;
    $('written').focus();
    getSelection().selectAllChildren($('written'));
    getSelection().collapseToEnd();
};

// A press goes on from the letters that were typed
function show() {
    isFresh = false;
    if (isTyping()) {
        $('written').textContent = typer.text;
        $('written').blur();
    }
    showWords();
}

function letter(time) {
    if (within !== null && tapped !== null && time - tapped <= within) return takeBack(time);
    tapped = time;
    const wanted = {lead_s: ms(typer.lead.seconds), chances: typer.chances.map(p => Math.round(p * 1e4) / 1e4)};
    const {late, fit} = typer.pressLetter(time);
    recorder.add('letter', {at: ms(time), period_s: typer.period, late_s: late.map(ms), ...wanted});
    fit.forEach((x, i) => letters[i].flash(x));
    show();
}

function takeBack(time) {
    recorder.add('double', {at: ms(time), gap_s: ms(time - tapped)});
    tapped = null;
    typer.unpress(time);
    typer.undo(time);
    show();
}

function word(time, seconds) {
    tapped = null;
    const period = typer.wordTurn, offered = typer.choices.map(({text, kind}) => ({text, kind}));
    const made = typer.pressWord(time);
    if (!made) return;
    recorder.add('word', {at: ms(time), period_s: ms(period), pressed_s: ms(seconds), offered, late_s: made.late.map(ms), chosen: made.id});
    show();
}

const isLong = () => pressed !== null && now() - pressed >= LONG;

const LISTENERS = {
    1: {
        down: (_, time) => {
            if (rest.press(time)) return;
            pressed = time;
            typer.startWords(time);
        },
        up: (_, time, seconds) => {
            if (pressed === null) return;
            pressed = null;
            if (seconds < LONG) letter(time - seconds);
            else word(time, seconds);
            typer.stopWords();
        },
        cancel: () => {
            pressed = null;
            typer.stopWords();
        },
    },
    2: {
        count: 2, surfaces: [$('letters'), $('words')],
        down: (which, time) => {if (!rest.press(time)) which ? word(time) : letter(time);},
    },
};

const SETTINGS = {
    switches(value) {
        stopListening();
        switches = Number(value);
        typer.parked = switches === 1;
        stopListening = listen(LISTENERS[switches]);
        showKey(letterKey, 0);
        showKey(wordKey, switches - 1, {long: switches === 1});
    },
    order(value) {typer.order = value;},
    model(value) {
        model = value;
        isFresh = true;
        $('trouble').textContent = '';
        typer.guesser.expect([]);
    },
    double(value) {
        within = value === 'off' ? null : Number(value);
        typer.wait = within === null ? 0 : within + AFTER_DOUBLE;
    },
};

function setSpeed() {
    typer.period = period_li[speed.value];
    typer.wordPeriod = period_li[Math.min(period_li.length - 1, speed.value + WORDS_FASTER)];
}

// Clocks for what is written, from now on
function restart() {
    tapped = null;
    typer.place(now());
    showWords();
}

function record() {
    recorder = new Recorder('keyboard', {switches, order: typer.order, model, long_press_s: switches === 1 ? LONG : null, double_tap_s: within});
    // The letters so far were pressed for before this recording
    if (typer.presses.length) recorder.add('typed', {at: ms(now()), letters: typer.presses.length});
}

const speed = speedSetting(2, () => {
    setSpeed();
    restart();
});
const rest = new RestMenu([['Slower', () => speed.by(-1)], ['Faster', () => speed.by(1)]]);
rest.paused = isTyping;

for (const [name, set] of Object.entries(SETTINGS)) {
    set(choice(name, value => {
        set(value);
        record();
        restart();
        if (name === 'model') lookAhead(typer.text);
    }));
}
setSpeed();
typer.start(now());
record();
if (sessionStorage.written) typer.type(sessionStorage.written, now());
showWords();
// For a reload, and for coming back
addEventListener('pagehide', () => {sessionStorage.written = `${$('written').textContent} `;});
window.typer = typer;

(function draw() {
    const time = now();
    main.classList.toggle('choosing', isLong());
    letters.forEach((clock, i) => clock.draw(typer.turnOf(typer.noon[i], time)));
    typer.choices.forEach((choice, i) => words[i].draw(typer.turnOf(choice, time)));
    requestAnimationFrame(draw);
})();
