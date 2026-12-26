// A frog hops to whichever nearby pad's clock is at noon. It eats the flies it lands on. The pond has no end and no
// way to lose, and more pads come within reach as flies are eaten.
import {period_li} from '../../js/oneclick/engine/config.mjs';
import {Timing, lateness} from '../../kit/timing.mjs';
import {listen, now, showKey} from '../../kit/switches.mjs';
import {Recorder, ms} from '../../kit/record.mjs';
import {randomFrom} from '../../kit/chance.mjs';
import {RestMenu} from '../../kit/menu.mjs';
import {speedSetting} from '../../kit/settings.mjs';

const GAP = 2.3, REACH = 3.35, HOP = 0.45, LEAD = 0.7, VIEW = 9.4; // VIEW: how many radii of a pad the shorter side of the window shows

const $ = id => document.getElementById(id), canvas = $('pond'), ctx = canvas.getContext('2d');
const random = randomFrom(String(Math.random())), recorder = new Recorder('hop'), timing = new Timing();
const css = getComputedStyle(document.documentElement), color = name => css.getPropertyValue(name);
const speed = speedSetting(3, () => offer(now()));
let eaten = 0, frog, pads = [], near = [], hopping = null, camera = {x: 0, y: 0}, ripples = [];
let full = 2; // how far around the frog there is no room for more pads

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

const scaleOf = (width, height) => Math.min(width, height) / VIEW;

// Somewhere between two distances from the frog, in units of a pad's radius
function padBetween(least, most) {
    const angle = random() * 2 * Math.PI, far = least + random() * (most - least);
    return {x: frog.x + far * Math.cos(angle), y: frog.y + far * Math.sin(angle), size: 0.75 + 0.25 * random(), notch: random() * 7, fly: false};
}

// Pads never touch. They come and go as far away as the window could show after another hop.
function grow() {
    const {clientWidth: width, clientHeight: height} = canvas, edge = Math.hypot(width, height) / 2 / scaleOf(width, height) + REACH + 1;
    pads = pads.filter(pad => distance(pad, frog) < edge);
    for (let tries = 0; tries < 8 * (edge ** 2 - full ** 2); tries++) {
        const pad = padBetween(full, edge);
        if (pads.every(other => distance(pad, other) > GAP)) pads.push(pad);
    }
    full = edge;
}

// How many hops each pad is from this one, for the pads that can be reached at all
function hopsFrom(start) {
    const hops = new Map([[start, 0]]);
    for (const pad of hops.keys()) for (const other of pads) if (!hops.has(other) && distance(pad, other) < REACH) hops.set(other, hops.get(pad) + 1);
    return hops;
}

// Which pads have clocks: three at first and up to six, the nearest ones and one that leads to a fly
function offer(time) {
    const count = Math.min(6, 3 + Math.floor(eaten / 4));
    const reachable = pads.filter(pad => pad !== frog && distance(pad, frog) < REACH).sort((a, b) => distance(a, frog) - distance(b, frog));
    const hops = hopsFrom(frog);
    let target = pads.filter(pad => pad.fly && hops.get(pad) <= 4).sort((a, b) => hops.get(a) - hops.get(b))[0];
    if (!target) {
        const places = pads.filter(pad => pad !== frog && hops.get(pad) <= 2);
        target = places[Math.floor(random() * places.length)];
        if (target) target.fly = true;
    }
    const left = target && hopsFrom(target), toward = target && reachable.reduce((best, pad) => left.get(pad) < left.get(best) ? pad : best);
    near = [toward, ...reachable.filter(pad => pad !== toward)].filter(Boolean).slice(0, count);
    // In order around the frog, so that neighbors in space are neighbors in time
    const period = period_li[speed.value], start = random();
    near.sort((a, b) => Math.atan2(a.y - frog.y, a.x - frog.x) - Math.atan2(b.y - frog.y, b.x - frog.x));
    near.forEach((pad, i) => {pad.noon = time + LEAD + ((i / near.length + start) % 1) * period;});
}

function press(time) {
    if (hopping) return;
    const period = period_li[speed.value], late = near.map(pad => lateness(time, pad.noon, period));
    const id = late.reduce((best, x, i) => Math.abs(x - timing.mean) < Math.abs(late[best] - timing.mean) ? i : best, 0), pad = near[id];
    recorder.add('hop', {at: ms(time), period_s: period, late_s: late.map(ms), chosen: id, flies: near.map(p => p.fly)});
    // With a fly on it, the pad was very likely meant
    if (pad.fly) timing.learn(late[id]);
    hopping = {from: frog, to: pad, start: time};
}

function land(time) {
    frog = hopping.to;
    full -= distance(hopping.from, frog);
    hopping = null;
    ripples.push({x: frog.x, y: frog.y, time});
    if (frog.fly) {
        frog.fly = false;
        eaten++;
        $('flies').textContent = eaten;
    }
    grow();
    offer(time);
}

function draw() {
    const time = now(), width = canvas.clientWidth, height = canvas.clientHeight, scale = scaleOf(width, height), period = period_li[speed.value];
    if (hopping && time > hopping.start + HOP) land(time);
    if (canvas.width !== Math.round(width * devicePixelRatio) || canvas.height !== Math.round(height * devicePixelRatio)) {
        canvas.width = Math.round(width * devicePixelRatio);
        canvas.height = Math.round(height * devicePixelRatio);
        grow();
    }
    const done = hopping ? Math.min(1, (time - hopping.start) / HOP) : 0;
    const at = hopping ? {x: hopping.from.x + (hopping.to.x - hopping.from.x) * done, y: hopping.from.y + (hopping.to.y - hopping.from.y) * done} : frog;
    camera.x += (at.x - camera.x) * 0.08;
    camera.y += (at.y - camera.y) * 0.08;
    ctx.setTransform(devicePixelRatio * scale, 0, 0, devicePixelRatio * scale, canvas.width / 2 - camera.x * scale * devicePixelRatio, canvas.height / 2 - camera.y * scale * devicePixelRatio);
    ctx.fillStyle = '#00bec1';
    ctx.fillRect(camera.x - 50, camera.y - 50, 100, 100);

    ripples = ripples.filter(r => time - r.time < 1.2);
    for (const r of ripples) {
        const age = (time - r.time) / 1.2;
        ctx.strokeStyle = `rgb(255 255 255 / ${0.8 * (1 - age)})`;
        ctx.lineWidth = 0.05;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 0.9 + age * 1.3, 0, 7);
        ctx.stroke();
    }
    for (const pad of pads) {
        const clock = !hopping && near.includes(pad);
        ctx.fillStyle = clock || pad === frog ? '#0b8a4b' : '#0a9c85';
        ctx.beginPath();
        ctx.moveTo(pad.x, pad.y);
        ctx.arc(pad.x, pad.y, pad.size * 0.98, pad.notch, pad.notch + 5.8);
        ctx.fill();
        if (pad.fly) fly(pad, time);
        if (clock) {
            const turn = (time - pad.noon) / period * 2 * Math.PI, ring = 0.74;
            ctx.lineWidth = 0.09;
            ctx.strokeStyle = 'rgb(255 255 255 / .45)';
            ctx.beginPath();
            ctx.arc(pad.x, pad.y, ring, 0, 7);
            ctx.stroke();
            ctx.fillStyle = '#ffc914';
            ctx.fillRect(pad.x - 0.06, pad.y - ring - 0.17, 0.12, 0.34);
            ctx.fillStyle = '#fff';
            ctx.beginPath();
            ctx.arc(pad.x + ring * Math.sin(turn), pad.y - ring * Math.cos(turn), 0.13, 0, 7);
            ctx.fill();
        }
    }
    const heading = hopping ? Math.atan2(hopping.to.y - hopping.from.y, hopping.to.x - hopping.from.x) + Math.PI / 2 : 0;
    drawFrog(at, 1 + 0.55 * Math.sin(Math.PI * done), heading, done);
    requestAnimationFrame(draw);
}

function fly({x, y}, time) {
    const dx = 0.12 * Math.sin(time * 5 + x), dy = 0.1 * Math.cos(time * 7 + y), beat = Math.abs(Math.sin(time * 40));
    ctx.fillStyle = 'rgb(255 255 255 / .85)';
    for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.ellipse(x + dx + side * 0.13, y + dy - 0.06, 0.15, 0.05 + 0.06 * beat, side * -0.5, 0, 7);
        ctx.fill();
    }
    ctx.fillStyle = '#111';
    ctx.beginPath();
    ctx.ellipse(x + dx, y + dy, 0.08, 0.13, 0, 0, 7);
    ctx.fill();
}

function drawFrog({x, y}, size, heading, stretch) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(size, size);
    ctx.rotate(heading);
    const leg = 0.12 + 0.3 * Math.sin(Math.PI * stretch);
    ctx.strokeStyle = ctx.fillStyle = '#a6e22e';
    ctx.lineCap = 'round';
    ctx.lineWidth = 0.13;
    for (const side of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(side * 0.2, 0.15);
        ctx.lineTo(side * 0.42, 0.12 + leg / 2);
        ctx.lineTo(side * 0.3, 0.25 + leg);
        ctx.moveTo(side * 0.2, -0.1);
        ctx.lineTo(side * 0.38, -0.25 - leg / 4);
        ctx.stroke();
    }
    ctx.beginPath();
    ctx.ellipse(0, 0, 0.27, 0.36, 0, 0, 7);
    ctx.fill();
    for (const side of [-1, 1]) {
        ctx.fillStyle = '#fff';
        ctx.beginPath();
        ctx.arc(side * 0.15, -0.27, 0.1, 0, 7);
        ctx.fill();
        ctx.fillStyle = '#111';
        ctx.beginPath();
        ctx.arc(side * 0.15, -0.3, 0.05, 0, 7);
        ctx.fill();
    }
    ctx.restore();
}

frog = {x: 0, y: 0, size: 0.95, notch: 1, fly: false};
pads = [frog, padBetween(GAP, REACH)]; // one is always in reach
grow();
offer(now());
const rest = new RestMenu([['Slower', () => speed.by(-1)], ['Faster', () => speed.by(1)]]);
listen({surfaces: [canvas], down: (_, time) => {if (!rest.press(time)) press(time);}});
showKey(document.querySelector('.key'), 0);
window.game = {hopsFrom, get near() { return near; }, get frog() { return frog; }, get pads() { return pads; }, get hopping() { return !!hopping; }, get eaten() { return eaten; }, get period() { return period_li[speed.value]; }};
draw();
