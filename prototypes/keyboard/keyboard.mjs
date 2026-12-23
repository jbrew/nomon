// A keyboard for one switch or two. With two, one is for letters and the other for words. With one, a short press
// is a letter, and a long one is a word, chosen by letting go.
import {period_li} from '../../js/oneclick/engine/config.mjs';
import {WordGuesser, alphabet} from '../../kit/words.mjs';
import {Typer, UNDO} from '../../kit/typer.mjs';
import {Clock} from '../../kit/clock.mjs';
import {listen, now} from '../../kit/switches.mjs';
import {Recorder, ms} from '../../kit/record.mjs';
import {RestMenu} from '../../kit/menu.mjs';
import {NextWords} from '../../kit/context.mjs';

const LONG = 0.35;

const $ = id => document.getElementById(id), params = new URLSearchParams(location.search);
const choose = (name, options) => options.includes(params.get(name)) ? params.get(name) : options[0];
const switches = Number(choose('switches', ['1', '2'])), order = choose('order', ['soonest', 'spread']);
const guesses = choose('guesses', ['list', 'textslinger']);
let speed = /^([1-9]|1\d|20)$/.test(params.get('speed')) ? Number(params.get('speed')) : 2;

const {unigrams} = await import('../../js/oneclick/engine/hybrid-words.mjs');
const typer = new Typer(new WordGuesser(unigrams), {order, period: period_li[speed], parked: switches === 1,
    onWord: guesses === 'textslinger' ? lookAhead : null});
const recorder = new Recorder('keyboard', {switches, order, guesses, long_press_s: switches === 1 ? LONG : null});
const letters = [...alphabet].map(label => new Clock($('letters'), {label}));
let words = [], pressed = null;
const server = new NextWords();

async function lookAhead(text) {
    try {
        const next = await server.after(text);
        $('trouble').textContent = '';
        if (!next || typer.text !== text) return;
        typer.expect(next, now());
        showWords();
    } catch (error) {
        $('trouble').textContent = 'No answer from TextSlinger';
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
    const guess = document.createElement('span'), caret = document.createElement('span');
    guess.className = 'guess';
    guess.textContent = typer.presses.length ? typer.choices[0]?.text ?? '' : '';
    caret.className = 'caret';
    $('text').replaceChildren(typer.text, caret, guess);
}

function letter(time) {
    const wanted = {lead_s: ms(typer.lead.seconds), chances: typer.chances.map(p => Math.round(p * 1e4) / 1e4)};
    const {late, fit} = typer.pressLetter(time);
    recorder.add('letter', {at: ms(time), period_s: typer.period, late_s: late.map(ms), ...wanted});
    fit.forEach((x, i) => letters[i].flash(x));
    showWords();
}

function word(time, seconds) {
    const offered = typer.choices.map(({text, kind}) => ({text, kind}));
    const made = typer.pressWord(time);
    if (!made) return;
    recorder.add('word', {at: ms(time), period_s: typer.wordPeriod, pressed_s: ms(seconds), offered, late_s: made.late.map(ms), chosen: made.id});
    showWords();
}

const rest = new RestMenu([['Slower', () => setSpeed(speed - 1)], ['Faster', () => setSpeed(speed + 1)]]);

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

for (const id of ['switches', 'order', 'guesses']) {
    $(id).value = {switches, order, guesses}[id];
    $(id).onchange = () => {
        params.set(id, $(id).value);
        location.search = params;
    };
}
$('slower').onclick = () => setSpeed(speed - 1);
$('faster').onclick = () => setSpeed(speed + 1);
$('save').onclick = () => recorder.download();
$('name').textContent = switches === 1 ? 'Long press' : 'Two switches';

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
