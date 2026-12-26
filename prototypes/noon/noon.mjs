// One clock at a time. In half the rounds the switch goes down at noon, in the other half it goes up at noon.
import {Clock} from '../../kit/clock.mjs';
import {listen, now, showKey} from '../../kit/switches.mjs';
import {lateness} from '../../kit/timing.mjs';
import {Recorder, ms} from '../../kit/record.mjs';
import {today, randomFrom, shuffled} from '../../kit/chance.mjs';
import {endMenu} from '../../kit/menu.mjs';

const EACH = 8, REST = 0.9, EDGE = 0.3;

const $ = id => document.getElementById(id), date = today();
const recorder = new Recorder('noon', {date});
const clock = new Clock($('stage')), key = document.querySelector('.key');
let round, rounds, results, running, shownUntil;

function begin(again) {
    const random = randomFrom(date + (again ? Math.random() : ''));
    // The same speeds for both, from slow to fast
    const periods = Array.from({length: EACH}, (_, i) => 4.6 - 3.2 * i / (EACH - 1));
    rounds = ['press', 'release'].flatMap(action => shuffled(periods, random).map(period => ({action, period, ahead: 0.35 + 0.5 * random()})));
    results = [];
    round = -1;
    $('end').classList.remove('shown');
    after.stop();
    next();
}

function next() {
    round++;
    $('stage').className = '';
    $('left').textContent = rounds[round] ? `${round + 1} / ${rounds.length}` : '';
    if (!rounds[round]) return finish();
    const {action, period, ahead} = rounds[round];
    clock.el.classList.toggle('word', action === 'release');
    key.classList.toggle('word', action === 'release');
    showKey(key, 0, {long: action === 'release'});
    clock.label = action === 'press' ? 'press' : 'press, let go at noon';
    // A clock for letting go waits until the switch is down
    running = action === 'press';
    rounds[round].noon = now() + ahead * period;
}

function score(time) {
    const {action, period, noon} = rounds[round], late = lateness(time, noon, period);
    results.push({action, late});
    recorder.add('noon', {at: ms(time), action, period_s: ms(period), late_s: ms(late)});
    clock.draw((time - noon) / period);
    clock.label = `${late < 0 ? '−' : '+'}${Math.round(Math.abs(late) * 1000)} ms`;
    $('stage').className = late < 0 ? 'early' : 'late';
    clock.flash(Math.max(0, 1 - Math.abs(late) / 0.15));
    running = false;
    shownUntil = now() + REST;
    plot();
    setTimeout(next, REST * 1000);
}

listen({
    surfaces: [$('main')],
    down: (_, time) => {
        const r = rounds[round];
        if (!r) return after.press(time);
        if (time < shownUntil) return;
        if (r.action === 'press') score(time);
        else {
            r.noon = time + r.ahead * r.period;
            r.down = true;
            running = true;
            clock.label = '';
        }
    },
    up: (_, time, seconds) => {
        const r = rounds[round];
        if (!r?.down) return;
        // Too short to have been aimed: wait for another press
        if (seconds < 0.25) askAgain();
        else {
            r.down = false;
            score(time);
        }
    },
    cancel: () => {if (rounds[round]?.down) askAgain();},
});

function askAgain() {
    rounds[round].down = running = false;
    clock.label = 'press, let go at noon';
}

const of = action => results.filter(r => r.action === action).map(r => r.late);
const middle = list => [...list].sort((a, b) => a - b)[Math.floor(list.length / 2)];
const typical = action => Math.round(1000 * middle(of(action).map(Math.abs)));

function finish() {
    for (const action of ['press', 'release']) $(action).textContent = `${typical(action)} ms`;
    $('end').classList.add('shown');
    key.classList.remove('word');
    showKey(key, 0);
    after.start();
    recorder.add('result', {press_ms: typical('press'), release_ms: typical('release')});
}

// Each press as a dot, early on the left, with a curve for each kind once there are a few
function plot() {
    const canvas = $('strip'), ctx = canvas.getContext('2d'), style = getComputedStyle(document.documentElement);
    const width = canvas.clientWidth, height = canvas.clientHeight, color = name => style.getPropertyValue(name);
    canvas.width = width * devicePixelRatio;
    canvas.height = height * devicePixelRatio;
    ctx.scale(devicePixelRatio, devicePixelRatio);
    const x = late => width / 2 + Math.max(-1, Math.min(1, late / EDGE)) * (width / 2 - 14);
    ctx.fillStyle = color('--noon');
    ctx.fillRect(width / 2 - 2, 0, 4, height);
    ['press', 'release'].forEach((action, row) => {
        const list = of(action), base = (row + 1) * height / 2 - 8;
        ctx.fillStyle = ctx.strokeStyle = color(action === 'press' ? '--letter' : '--word');
        if (list.length > 2) {
            const mean = list.reduce((a, b) => a + b) / list.length, sd = Math.max(0.015, Math.sqrt(list.reduce((a, b) => a + (b - mean) ** 2, 0) / list.length));
            ctx.beginPath();
            for (let late = -EDGE; late <= EDGE; late += EDGE / 100) ctx.lineTo(x(late), base - (height / 2 - 18) * Math.exp(-((late - mean) ** 2) / (2 * sd * sd)));
            ctx.lineWidth = 2;
            ctx.stroke();
        }
        for (const late of list) {
            ctx.beginPath();
            ctx.arc(x(late), base, 5, 0, 7);
            ctx.fill();
        }
    });
}

const after = endMenu($('after'), ['Again', () => {begin(true); plot();}],
    () => `Noon ${date}\npress ${typical('press')} ms, let go ${typical('release')} ms\n${location.origin}${location.pathname}`);
addEventListener('resize', plot);

begin();
plot();
window.game = {get round() { return rounds[round]; }, get waiting() { return now() < (shownUntil ?? 0); }, results: () => results};

(function draw() {
    const r = rounds[round];
    if (r && (running || (r.action === 'release' && !r.down && now() > (shownUntil ?? 0)))) clock.draw(((running ? now() : 0) - (running ? r.noon : r.ahead * r.period)) / r.period);
    requestAnimationFrame(draw);
})();
