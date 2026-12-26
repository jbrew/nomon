// Type the first line of a novel. With one switch, a word is done as soon as it is the likeliest guess, or, once every
// letter is pressed, one of the guesses. With two, or with a long press, the player chooses the word from the guesses.
// Close presses are good enough. Later words have more letters on screen. With letters in a row (rows.mjs), every letter
// is pressed for, and there are no guesses.
import {period_li} from '../../js/oneclick/engine/config.mjs';
import {WordGuesser, alphabet} from '../../kit/words.mjs';
import {Typer, UNDO} from '../../kit/typer.mjs';
import {Clock} from '../../kit/clock.mjs';
import {listen, now, showKey} from '../../kit/switches.mjs';
import {Recorder, ms} from '../../kit/record.mjs';
import {today, randomFrom, shuffled} from '../../kit/chance.mjs';
import {RestMenu, endMenu} from '../../kit/menu.mjs';
import {choice} from '../../kit/settings.mjs';
import {Rows, PERIOD as ROW_PERIOD} from './rows.mjs';

const EXTRA = [1, 2, 4, 7, 11, 16, 27], MOST_WITH_ROWS = 12, LONG = 0.35;

const $ = id => document.getElementById(id), date = today(), [wordKey, letterKey, endKey] = document.querySelectorAll('.key');
const lines = await (await fetch('lines.json')).json();
const {unigrams} = await import('../../js/oneclick/engine/hybrid-words.mjs');
const guesser = new WordGuesser(unigrams);
const clocks = [...alphabet].map(label => new Clock($('letters'), {label}));
// Everyone starts with the same line on the same day
const deck = shuffled(lines, randomFrom(date));
let switches, choosing, rows = null, period, recorder; // switches: '1', '2', or 'long' for one with a long press for words. rows: null for likely letters first
let number = -1, typer, words, done, spelled, presses, began, finished, offered = [], pressed = null; // spelled: letters done of a word in rows
let clearing = null; // the timer that clears a word with a letter too many

function nextLine() {
    number++;
    words = deck[number % deck.length].text.split(' ');
    done = 0;
    spelled = 0;
    presses = 0;
    began = null;
    finished = false;
    typer = null;
    $('main').classList.remove('over');
    after.stop();
    nextWord(now());
}

function nextWord(time) {
    keep();
    const word = words[done];
    if (word === undefined) return finish();
    const step = number * words.length + done, random = randomFrom(date + word + done);
    const others = shuffled([...alphabet].filter(letter => !word.includes(letter)), random)
        .slice(0, Math.min(EXTRA[Math.min(step, EXTRA.length - 1)], rows ? MOST_WITH_ROWS - new Set(word).size : Infinity));
    const before = typer;
    typer = new Typer(guesser, {period, letters: word + others.join(''), parked: switches === 'long'});
    // What is known about this person's timing stays from word to word
    if (before) Object.assign(typer, {timing: before.timing, wordTiming: before.wordTiming, lead: before.lead});
    typer.start(time);
    spelled = 0;
    rows?.start(word, 0, typer.shown, time);
    clocks.forEach((clock, i) => {clock.el.style.display = typer.shown[i] ? '' : 'none';});
    write();
    fit();
}

// As many columns as make the clocks largest
function fit() {
    const shown = typer.shown.filter(Boolean).length, {clientWidth: width, clientHeight: height} = $('letters');
    const size = columns => Math.min(width / columns, height / Math.ceil(shown / columns));
    let best = 1;
    for (let columns = 2; columns <= shown; columns++) if (size(columns) > size(best)) best = columns;
    $('letters').style.setProperty('--columns', best);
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
        const n = rows ? spelled : Math.min(typer.presses.length, word.length), next = rows ? rows.letters.length : 1, guess = document.createElement('i');
        guess.textContent = n && !choosing && !rows ? typer.choices[0]?.text ?? '' : '';
        el.append(...[...word].map((letter, i) => {
            const isTyped = i < n ? rows || typer.hit(i, letter) : i < n + next && rows?.hits.has(letter), part = document.createElement(isTyped ? 'b' : i >= n && i < n + next ? 'u' : 'span');
            part.textContent = letter;
            return part;
        }), guess);
        return [el, ' '];
    }));
    $('undo').disabled = finished || !typer.presses.length;
    showWords();
}

function showWords() {
    $('words').replaceChildren(wordKey);
    offered = finished || !choosing ? [] : typer.choices.map(({text, kind}) => {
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
    const word = words[done], late = typer.wordLateness(time);
    const id = typer.nearest(late, typer.wordTiming.mean), {text, kind} = typer.choices[id];
    recorder.add('choice', {at: ms(time), period_s: ms(typer.wordTurn), pressed_s: ms(seconds), word, offered: typer.choices.map(({text, kind}) => ({text, kind})), late_s: late.map(ms), chosen: id});
    if (kind === UNDO) return clear();
    offered[id].flash(1);
    if (text !== word) return;
    typer.learnWord(late[id]);
    complete(time);
}

function complete(time) {
    const word = words[done];
    if (!rows) recorder.add('word', {at: ms(time), word, presses: typer.presses.length});
    typer.write(word, time);
    done++;
    nextWord(time);
}

function press(time) {
    if (finished) return;
    began ??= time;
    presses++;
    if (rows) {
        clocks[rows.press(time, typer.timing)].flash(1);
        return write();
    }
    const word = words[done], n = typer.presses.length, wanted = alphabet.indexOf(word[n]);
    const chances = typer.chances.map(p => Math.round(p * 1e4) / 1e4), {late, fit} = typer.pressLetter(time);
    recorder.add('letter', {at: ms(time), period_s: period, word, wanted: wanted < 0 ? null : word[n], late_s: late.map(ms), chances, lead_s: ms(typer.lead.seconds)});
    fit.forEach((x, i) => clocks[i].flash(x));
    const spelled = typer.presses.length === word.length;
    if (!choosing && (typer.choices[0]?.text === word || (spelled && guesser.guess({whole: 4}).whole.some(w => w.text === word)))) complete(time);
    else write();
    // Past the end of the word there is nothing left to press for
    if (!finished && typer.presses.length >= words[done].length && !(choosing && typer.choices.some(({text}) => text === word))) clearing ??= setTimeout(clear, 600);
}

function endRow(time) {
    const word = words[done], {letters, gap} = rows;
    // With no presses, nobody was playing
    if (rows.presses.length) {
        const count = rows.finish();
        recorder.add('row', {at: ms(time), word, letters, gap_s: ms(gap), period_s: period, presses_s: rows.presses.map(ms), spelled: count});
        spelled += count;
        if (spelled === word.length) return complete(time);
    }
    startRow(time);
}

function startRow(time) {
    rows.start(words[done], spelled, typer.shown, time);
    write();
}

function keep() {
    clearTimeout(clearing);
    clearing = null;
}

function clear() {
    keep();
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
    $('gap').textContent = rows?.kept.length ? `${Math.min(...rows.kept).toFixed(2)} s apart` : '';
    recorder.add('result', {line: text, presses, letters, seconds: ms(seconds)});
    $('main').classList.add('over');
    after.start();
}

const after = endMenu($('after'), ['Next', nextLine],
    () => `Opening lines ${date}\n${['presses', 'speed', 'gap'].map(id => $(id).textContent).filter(Boolean).join(', ')}\n${location.href}`);
const rest = new RestMenu([['Clear the word', clear], ['Another line', nextLine]]);
rest.paused = () => finished;

const isLong = () => pressed !== null && now() - pressed >= LONG;
const isForMenu = time => finished ? (after.press(time), true) : rest.press(time);

const LISTENERS = {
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
        cancel: () => {
            pressed = null;
            typer.stopWords();
        },
    },
};
$('undo').onclick = clear;
showKey(endKey, 0);

const settings = {}, menu = name => document.querySelector(`select[name=${name}]`);
let stopListening = () => {};

// With letters in a row there are no words to choose, so one switch is enough
function arrange() {
    rows = settings.letters === 'row' ? new Rows() : null;
    switches = rows ? '1' : settings.switches;
    choosing = switches !== '1';
    period = rows ? ROW_PERIOD : period_li[4];
    recorder = new Recorder('lines', {date, switches, letters: settings.letters, long_press_s: switches === 'long' ? LONG : null});
    stopListening();
    stopListening = listen(LISTENERS[switches]);
    showKey(letterKey, 0);
    showKey(wordKey, switches === 'long' ? 0 : 1, {long: switches === 'long'});
    $('undo').hidden = menu('switches').disabled = !!rows;
    $('main').classList.toggle('words', choosing);
}

settings.letters = choice('letters', value => {
    settings.letters = value;
    arrange();
    if (!finished) nextWord(now());
});
settings.switches = choice('switches', value => {
    settings.switches = value;
    arrange();
    if (finished) return;
    typer.parked = switches === 'long';
    typer.place(now());
    fit();
    write();
});
arrange();
nextLine();
addEventListener('resize', fit);
window.game = {get rows() { return rows; }, get typer() { return typer; }, get spelled() { return spelled; }, get word() { return words[done]; }, get finished() { return finished; }};

let wasOpen = false;
(function draw() {
    const time = now();
    if (rows && !finished && !rest.open) {
        // A row waits behind the menu, and starts from the top when it closes
        if (wasOpen) startRow(time);
        else if (time > rows.end) endRow(time);
    }
    wasOpen = rest.open;
    $('main').classList.toggle('choosing', isLong());
    offered.forEach((clock, i) => clock.draw(typer.turnOf(typer.choices[i], time)));
    if (!finished) clocks.forEach((clock, i) => {if (typer.shown[i]) clock.draw(typer.turnOf(rows ? rows.noon[i] : typer.noon[i], time));});
    requestAnimationFrame(draw);
})();
