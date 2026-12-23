// The letters of a word reach noon one after another. Press for all of them and the next word's letters are closer
// together; miss one and they are further apart. It ends up near the shortest gap that this person can follow.
import {alphabet} from '../../kit/words.mjs';
import {Clock} from '../../kit/clock.mjs';
import {listen, now} from '../../kit/switches.mjs';
import {Timing, inARow, lateness} from '../../kit/timing.mjs';
import {Recorder, ms} from '../../kit/record.mjs';
import {today, randomFrom, shuffled} from '../../kit/chance.mjs';
import {RestMenu, buttonRow, leave} from '../../kit/menu.mjs';

const RUNS = 12, LETTERS = 12, PERIOD = 5, LOOK = 2.2, PAUSE = 1.1;
const FIRST = 'abcde', FIRST_GAP = 0.7, CLOSER = 0.8, FURTHER = 1.25, WIDEST = 0.8;

const $ = id => document.getElementById(id), date = today();
const words = await (await fetch('words.json')).json();
const recorder = new Recorder('runs', {date}), timing = new Timing();
const clocks = [...alphabet].map(label => new Clock($('letters'), {label}));
let deck, runs, gap, run, phase, until;

function begin(again) {
    // Everyone gets the same words on the same day
    deck = [FIRST, ...shuffled(words, randomFrom(date + (again ? Math.random() : '')))];
    runs = [];
    gap = FIRST_GAP;
    $('main').classList.remove('over');
    after.stop();
    play();
}

function play() {
    const word = deck[runs.length], random = randomFrom(date + word), start = now() + LOOK;
    const others = shuffled([...alphabet].filter(letter => !word.includes(letter)), random).slice(0, LETTERS - word.length);
    const last = (word.length - 1) * gap, order = [...word, ...others], wait = inARow(word.length, others.length, {gap, period: PERIOD});
    const noon = [...alphabet].map(letter => order.includes(letter) ? start + wait[order.indexOf(letter)] : null);
    run = {word, gap, start, end: start + last + Math.min(0.4, gap / 2 + 0.1), noon, hits: new Set(), presses: []};
    phase = 'run';
    clocks.forEach((clock, i) => {clock.el.hidden = noon[i] === null;});
    show();
}

function press(time) {
    if (phase !== 'run') return;
    run.presses.push(ms(time - run.start));
    const late = run.noon.map(noon => noon === null ? null : lateness(time, noon, PERIOD));
    const off = i => late[i] === null ? Infinity : Math.abs(late[i] - timing.mean);
    const id = late.reduce((best, _, i) => off(i) < off(best) ? i : best, 0);
    clocks[id].flash(1);
    if (!run.word.includes(alphabet[id])) return;
    run.hits.add(alphabet[id]);
    timing.learn(late[id]);
    show();
}

function judge(time) {
    // Nobody was playing
    if (!run.presses.length) return play();
    // Hammering the switch would catch every letter of a fast run
    const kept = run.hits.size === run.word.length && run.presses.length <= run.word.length + 1;
    recorder.add('run', {at: ms(time), word: run.word, gap_s: ms(gap), period_s: PERIOD, presses_s: run.presses, kept});
    runs.push({gap, kept});
    gap = Math.min(WIDEST, gap * (kept ? CLOSER : FURTHER));
    phase = 'shown';
    until = time + PAUSE;
    show();
}

function show() {
    $('word').replaceChildren(...[...run.word].map(letter => {
        const el = document.createElement('span');
        el.textContent = letter;
        el.className = run.hits.has(letter) ? 'hit' : '';
        return el;
    }));
    const bars = runs.map(({gap, kept}) => ({gap, name: kept ? 'kept' : ''}));
    if (phase === 'run') bars.push({gap, name: 'now'});
    $('gaps').replaceChildren(...bars.map(({gap, name}) => {
        const el = document.createElement('div');
        el.className = name;
        el.style.height = `${100 * gap / WIDEST}%`;
        return el;
    }));
}

const best = () => {
    const kept = runs.filter(run => run.kept).map(run => run.gap);
    return kept.length ? `${Math.min(...kept).toFixed(2)} s apart` : '—';
};

function finish() {
    phase = 'over';
    $('best').textContent = best();
    recorder.add('result', {gaps_s: runs.map(run => ms(run.gap)), kept: runs.map(run => run.kept)});
    $('main').classList.add('over');
    after.start();
}

const after = buttonRow($('after'), [['Again', () => begin(true)], ['Copy', async button => {
    await navigator.clipboard.writeText(`Runs ${date}\n${best()}\n${location.origin}${location.pathname}`);
    button.querySelector('span').textContent = 'Copied';
    after.start();
}], ['All prototypes', leave]]);
const rest = new RestMenu([['Start over', () => begin(true)]]);
rest.paused = () => phase === 'over';

listen({surfaces: [$('main')], down: (_, time) => {
    if (phase === 'over') after.press(time);
    else if (!rest.press(time)) press(time);
}});
$('save').onclick = () => recorder.download();

begin();
window.game = {get run() { return run; }, get phase() { return phase; }, get gap() { return gap; }, runs: () => runs};

let wasOpen = false;
(function draw() {
    const time = now();
    // The run waits behind the menu, and starts from the top when it closes
    if (wasOpen && !rest.open && phase === 'run') play();
    wasOpen = rest.open;
    if (phase === 'run' && time > run.end && !rest.open) judge(time);
    else if (phase === 'shown' && time > until) runs.length < RUNS ? play() : finish();
    if (phase === 'run') clocks.forEach((clock, i) => {if (run.noon[i] !== null) clock.draw((time - run.noon[i]) / PERIOD);});
    requestAnimationFrame(draw);
})();
