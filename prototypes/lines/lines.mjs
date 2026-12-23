// Type the first line of a novel. With one switch, a word is done as soon as it is the likeliest guess, or, once every
// letter is pressed, one of the guesses. With two, or with a long press, the player chooses the word from the guesses.
// Close presses are good enough. Later words have more letters on screen.
import {period_li} from '../../js/oneclick/engine/config.mjs';
import {WordGuesser, alphabet} from '../../kit/words.mjs';
import {Typer, UNDO} from '../../kit/typer.mjs';
import {Clock} from '../../kit/clock.mjs';
import {listen, now} from '../../kit/switches.mjs';
import {lateness} from '../../kit/timing.mjs';
import {Recorder, ms} from '../../kit/record.mjs';
import {today, randomFrom, shuffled} from '../../kit/chance.mjs';
import {RestMenu, buttonRow, leave} from '../../kit/menu.mjs';

const PERIOD = period_li[4], EXTRA = [1, 2, 4, 7, 11, 16, 27], LONG = 0.35;

const $ = id => document.getElementById(id), date = today(), params = new URLSearchParams(location.search);
// 1, or 2, or one with a long press for words
const switches = ['long', '2'].includes(params.get('switches')) ? params.get('switches') : '1', choosing = switches !== '1';
const lines = await (await fetch('lines.json')).json();
const {unigrams} = await import('../../js/oneclick/engine/hybrid-words.mjs');
const guesser = new WordGuesser(unigrams), recorder = new Recorder('lines', {date, switches, long_press_s: switches === 'long' ? LONG : null});
const clocks = [...alphabet].map(label => new Clock($('letters'), {label}));
// Everyone starts with the same line on the same day
const deck = shuffled(lines, randomFrom(date));
let number = -1, typer, words, done, presses, began, finished, offered = [], pressed = null;

function nextLine() {
    number++;
    words = deck[number % deck.length].text.split(' ');
    done = 0;
    presses = 0;
    began = null;
    finished = false;
    typer = null;
    $('main').classList.remove('over');
    after.stop();
    nextWord(now());
}

function nextWord(time) {
    const word = words[done];
    if (word === undefined) return finish();
    const step = number * words.length + done, random = randomFrom(date + word + done);
    const others = shuffled([...alphabet].filter(letter => !word.includes(letter)), random).slice(0, EXTRA[Math.min(step, EXTRA.length - 1)]);
    const before = typer;
    typer = new Typer(guesser, {period: PERIOD, letters: word + others.join(''), parked: switches === 'long'});
    // What is known about this person's timing stays from word to word
    if (before) Object.assign(typer, {timing: before.timing, wordTiming: before.wordTiming, lead: before.lead});
    typer.start(time);
    const shown = typer.shown.filter(Boolean).length;
    $('letters').style.setProperty('--columns', Math.max(3, Math.ceil(Math.sqrt(shown * $('letters').clientWidth / Math.max(1, $('letters').clientHeight)))));
    clocks.forEach((clock, i) => {clock.el.style.display = typer.shown[i] ? '' : 'none';});
    write();
}

function write() {
    $('line').replaceChildren(...words.flatMap((word, i) => {
        const el = document.createElement('span');
        if (i < done) el.className = 'done';
        if (i !== done) {
            el.textContent = word;
            return [el, ' '];
        }
        el.className = 'now';
        const n = Math.min(typer.presses.length, word.length), typed = document.createElement('b'), next = document.createElement('u'), guess = document.createElement('i');
        typed.textContent = word.slice(0, n);
        next.textContent = word.slice(n, n + 1);
        guess.textContent = n && !choosing ? typer.choices[0]?.text ?? '' : '';
        el.append(typed, next, word.slice(n + 1), guess);
        return [el, ' '];
    }));
    if (choosing) showWords();
}

function showWords() {
    $('words').replaceChildren();
    offered = finished ? [] : typer.choices.map(({text, kind}) => {
        const clock = new Clock($('words'), {label: kind === UNDO ? '⌫' : text, kind: 'word', beside: true});
        clock.el.classList.add(kind);
        return clock;
    });
}

// Chooses the word whose clock is nearest to noon. Only the right one is written.
function choose(time, seconds) {
    if (finished || !offered.length) return;
    began ??= time;
    presses++;
    const word = words[done], late = typer.choices.map(choice => lateness(time, choice.noon, typer.wordPeriod));
    const id = typer.nearest(late, typer.wordTiming.mean), {text, kind} = typer.choices[id];
    recorder.add('choice', {at: ms(time), period_s: typer.wordPeriod, pressed_s: ms(seconds), word, offered: typer.choices.map(({text, kind}) => ({text, kind})), late_s: late.map(ms), chosen: id});
    if (kind === UNDO) return clear();
    offered[id].flash(1);
    if (text !== word) return;
    typer.wordTiming.learn(late[id]);
    complete(time);
}

function complete(time) {
    const word = words[done];
    recorder.add('word', {at: ms(time), word, presses: typer.presses.length});
    typer.write(word, time);
    done++;
    nextWord(time);
}

function press(time) {
    if (finished) return;
    began ??= time;
    presses++;
    const word = words[done], n = typer.presses.length, wanted = alphabet.indexOf(word[n]);
    const chances = typer.chances.map(p => Math.round(p * 1e4) / 1e4), {late, fit} = typer.pressLetter(time);
    recorder.add('letter', {at: ms(time), period_s: PERIOD, word, wanted: wanted < 0 ? null : word[n], late_s: late.map(ms), chances, lead_s: ms(typer.lead.seconds)});
    fit.forEach((x, i) => clocks[i].flash(x));
    const spelled = typer.presses.length === word.length;
    if (!choosing && (typer.choices[0]?.text === word || (spelled && guesser.guess({whole: 4}).whole.some(w => w.text === word)))) complete(time);
    else write();
    // Past the end of the word there is nothing left to press for
    if (!finished && typer.presses.length >= words[done].length && !(choosing && typer.choices.some(({text}) => text === word))) setTimeout(clear, 600);
}

function clear() {
    if (finished || !typer.presses.length) return;
    recorder.add('clear', {at: ms(now()), word: words[done], presses: typer.presses.length});
    typer.start(now());
    write();
}

function finish() {
    finished = true;
    const {text, from} = deck[number % deck.length], seconds = now() - began, letters = text.replaceAll(' ', '').length;
    write();
    $('from').textContent = from;
    $('presses').textContent = `${letters} letters, ${presses} presses`;
    $('speed').textContent = `${(text.length / 5 / (seconds / 60)).toFixed(1)} words a minute`;
    recorder.add('result', {line: text, presses, letters, seconds: ms(seconds)});
    $('main').classList.add('over');
    after.start();
}

const after = buttonRow($('after'), [['Next', nextLine], ['Copy', async button => {
    await navigator.clipboard.writeText(`Opening lines ${date}\n${$('presses').textContent}, ${$('speed').textContent}\n${location.origin}${location.pathname}${choosing ? `?switches=${switches}` : ''}`);
    button.querySelector('span').textContent = 'Copied';
    after.start();
}], ['All prototypes', leave]]);
const rest = new RestMenu([['Clear the word', clear], ['Another line', nextLine]]);
rest.paused = () => finished;

const isLong = () => pressed !== null && now() - pressed >= LONG;
const isForMenu = time => finished ? (after.press(time), true) : rest.press(time);

listen({
    1: {surfaces: [$('main')], down: (_, time) => {if (!isForMenu(time)) press(time);}},
    2: {count: 2, surfaces: [$('letters'), $('words')], down: (which, time) => {if (!isForMenu(time)) which ? choose(time) : press(time);}},
    long: {
        surfaces: [$('main')],
        down: (_, time) => {
            if (isForMenu(time)) return;
            pressed = time;
            typer.startWords(time);
        },
        up: (_, time, seconds) => {
            if (pressed === null) return;
            pressed = null;
            if (seconds < LONG) press(time - seconds);
            else choose(time, seconds);
            typer.stopWords();
        },
    },
}[switches]);
$('undo').onclick = clear;
$('switches').value = switches;
$('switches').onchange = () => {location.search = `switches=${$('switches').value}`;};
$('main').classList.toggle('words', choosing);
$('save').onclick = () => recorder.download();

nextLine();
window.game = {get typer() { return typer; }, get word() { return words[done]; }, get finished() { return finished; }};

(function draw() {
    const time = now();
    $('main').classList.toggle('choosing', isLong());
    offered.forEach((clock, i) => clock.draw(typer.turnOf(typer.choices[i], time)));
    if (!finished) clocks.forEach((clock, i) => {if (typer.shown[i]) clock.draw(typer.turnOf(typer.noon[i], time));});
    requestAnimationFrame(draw);
})();
