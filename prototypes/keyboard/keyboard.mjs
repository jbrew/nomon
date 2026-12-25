// A keyboard for one switch or two. With two, one is for letters and the other for words. With one, a short press
// is a letter, and a long one is a word, chosen by letting go. Two quick taps for letters can take back what was written.
import {period_li} from '../../js/oneclick/engine/config.mjs';
import {WordGuesser, alphabet} from '../../kit/words.mjs';
import {Typer, UNDO} from '../../kit/typer.mjs';
import {Clock} from '../../kit/clock.mjs';
import {listen, now} from '../../kit/switches.mjs';
import {Recorder, ms} from '../../kit/record.mjs';
import {RestMenu} from '../../kit/menu.mjs';
import {NextWords} from '../../kit/context.mjs';
import {SmolLM2} from '../../kit/smollm2.mjs';

const LONG = 0.35, AFTER_DOUBLE = 0.15; // how long after a second tap could come the first letter clock reaches noon

const $ = id => document.getElementById(id), params = new URLSearchParams(location.search);
const choose = (name, options) => options.includes(params.get(name)) ? params.get(name) : options[0];
const switches = Number(choose('switches', ['1', '2'])), order = choose('order', ['soonest', 'balanced', 'spread']);
const guesses = choose('guesses', ['list', 'textslinger', 'smollm2']), double = choose('double', ['off', '0.3', '0.5', '0.8']);
const within = double === 'off' ? null : Number(double); // seconds from one tap to the next
let speed = /^([1-9]|1\d|20)$/.test(params.get('speed')) ? Number(params.get('speed')) : 2;

const {unigrams} = await import('../../js/oneclick/engine/hybrid-words.mjs');
const typer = new Typer(new WordGuesser(unigrams), {order, period: period_li[speed], parked: switches === 1,
    wait: within === null ? 0 : within + AFTER_DOUBLE, onWord: guesses === 'list' ? null : lookAhead});
const recorder = new Recorder('keyboard', {switches, order, guesses, long_press_s: switches === 1 ? LONG : null, double_tap_s: within});
const letters = [...alphabet].map(label => new Clock($('letters'), {label}));
let words = [], pressed = null, tapped = null; // when the last letter was pressed, if nothing came after it
const model = {
    textslinger: () => new NextWords(),
    smollm2: () => new SmolLM2(unigrams, done => {$('trouble').textContent = `Downloading SmolLM2, ${Math.round(100 * done)}%`;}),
}[guesses]?.();

async function lookAhead(text) {
    try {
        const next = await model.after(text);
        $('trouble').textContent = '';
        if (!next || typer.text !== text) return;
        typer.expect(next, now());
        showWords();
    } catch (error) {
        $('trouble').textContent = guesses === 'smollm2' ? error.message : 'No answer from TextSlinger';
        console.error(error);
    }
}

function showWords() {
    $('words').replaceChildren();
    words = typer.choices.map(({text, kind}) => {
        const clock = new Clock($('words'), {label: kind === UNDO ? `⌫ ${text}` : text, kind: 'word', beside: true});
        clock.el.classList.add(kind);
        return clock;
    });
    if (!isTyping()) $('written').textContent = typer.text;
    document.querySelector('.guess').textContent = !isTyping() && typer.presses.length ? typer.choices[0]?.text ?? '' : '';
}

const isTyping = () => document.activeElement === $('written');

// Clicking in the text and typing goes anywhere at once. The clocks and guesses follow each letter.
$('written').oninput = () => {
    tapped = null;
    typer.type($('written').textContent, now());
    recorder.add('typed', {at: ms(now()), letters: typer.presses.length});
    showWords();
};
$('written').onkeydown = e => {
    if (e.key !== 'Enter' && e.key !== 'Escape') return;
    e.preventDefault();
    $('written').blur();
};
$('written').onblur = () => {
    rest.close();
    typer.place(now());
    showWords();
};
$('text').onclick = e => {
    if (e.target === $('written')) return;
    $('written').focus();
    getSelection().selectAllChildren($('written'));
    getSelection().collapseToEnd();
};

function letter(time) {
    if (within !== null && tapped !== null && time - tapped <= within) return takeBack(time);
    tapped = time;
    const wanted = {lead_s: ms(typer.lead.seconds), chances: typer.chances.map(p => Math.round(p * 1e4) / 1e4)};
    const {late, fit} = typer.pressLetter(time);
    recorder.add('letter', {at: ms(time), period_s: typer.period, late_s: late.map(ms), ...wanted});
    fit.forEach((x, i) => letters[i].flash(x));
    showWords();
}

function takeBack(time) {
    recorder.add('double', {at: ms(time), gap_s: ms(time - tapped)});
    tapped = null;
    typer.unpress(time);
    typer.undo(time);
    showWords();
}

function word(time, seconds) {
    tapped = null;
    const period = typer.wordTurn, offered = typer.choices.map(({text, kind}) => ({text, kind}));
    const made = typer.pressWord(time);
    if (!made) return;
    recorder.add('word', {at: ms(time), period_s: ms(period), pressed_s: ms(seconds), offered, late_s: made.late.map(ms), chosen: made.id});
    showWords();
}

const rest = new RestMenu([['Slower', () => setSpeed(speed - 1)], ['Faster', () => setSpeed(speed + 1)]]);

rest.paused = isTyping;

const isLong = () => pressed !== null && now() - pressed >= LONG;

listen(switches === 2 ? {
    count: 2, surfaces: [$('letters'), $('words')],
    down: (which, time) => {if (!rest.press(time)) which ? word(time) : letter(time);},
} : {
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
});

function setSpeed(value) {
    speed = Math.min(20, Math.max(1, value));
    typer.period = period_li[speed];
    $('speed').textContent = speed;
    params.set('speed', speed);
    history.replaceState(null, '', `?${params}`);
    typer.place(now());
    showWords();
}

for (const id of ['switches', 'order', 'guesses', 'double']) {
    $(id).value = {switches, order, guesses, double}[id];
    $(id).onchange = () => {
        params.set(id, $(id).value);
        location.search = params;
    };
}
$('slower').onclick = () => setSpeed(speed - 1);
$('faster').onclick = () => setSpeed(speed + 1);

typer.start(now());
setSpeed(speed);
window.typer = typer;

(function draw() {
    const time = now();
    document.querySelector('main').classList.toggle('choosing', isLong());
    letters.forEach((clock, i) => clock.draw(typer.turnOf(typer.noon[i], time)));
    typer.choices.forEach((choice, i) => words[i].draw(typer.turnOf(choice, time)));
    requestAnimationFrame(draw);
})();
