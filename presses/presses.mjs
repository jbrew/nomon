// Shows how far presses were from the noon of the clock they were for, in this browser's recordings and in files.
import {kept, removeKept} from '../kit/record.mjs';
import {aimed, read, summary, written} from '../kit/recordings.mjs';
import {listen} from '../kit/switches.mjs';
import {RestMenu} from '../kit/menu.mjs';

const EDGE = 0.4, BIN = 0.02; // s
const NAMES = {noon: 'Noon', lines: 'Opening lines', keyboard: 'Long press'};
const KINDS = {press: 'press', release: 'let go', letter: 'letters', word: 'words'};

const $ = id => document.getElementById(id);
const el = (name, properties = {}, ...children) => {
    const element = Object.assign(document.createElement(name), properties);
    element.append(...children);
    return element;
};
const files = []; // {name, lines}
let here = [];

// Bars for each fiftieth of a second, with a gray one at each end for the presses further away than that
function strip(late) {
    const bins = Array(Math.round(2 * EDGE / BIN) + 2).fill(0);
    for (const x of late) bins[Math.max(0, Math.min(bins.length - 1, Math.floor((x + EDGE) / BIN) + 1))]++;
    const most = Math.max(...bins), middle = bins.length / 2;
    const svg = el('div');
    svg.innerHTML = `<svg viewBox="0 0 ${bins.length} 1" preserveAspectRatio="none" aria-hidden="true"><line x1="${middle}" x2="${middle}" y1="0" y2="1"/>${
        bins.map((n, i) => n ? `<rect x="${i + 0.08}" width="0.84" y="${1 - n / most}" height="${n / most}"${i % (bins.length - 1) ? '' : ' class="further"'}/>` : '').join('')}</svg>`;
    return svg;
}

const signed = seconds => `${['−', '', '+'][Math.sign(Math.round(seconds * 100)) + 1]}${Math.abs(seconds).toFixed(2)} s`;

function table(lines) {
    const rows = Map.groupBy(aimed(lines), ({prototype, kind}) => `${NAMES[prototype] ?? prototype}, ${KINDS[kind]}`);
    if (!rows.size) return '';
    return el('table', {},
        el('thead', {}, el('tr', {}, el('th'), el('th', {className: 'number', textContent: 'Presses'}),
            el('th', {className: 'strip'}, el('div', {}, ...[`${EDGE} s early`, 'noon', `${EDGE} s late`].map(textContent => el('span', {textContent})))),
            el('th', {className: 'number', textContent: 'Middle'}), el('th', {className: 'number', textContent: '9 in 10 within'}))),
        el('tbody', {}, ...[...rows].map(([name, presses]) => {
            const late = presses.map(press => press.late), {count, middle, within} = summary(late);
            return el('tr', {className: ['release', 'word'].includes(presses[0].kind) ? 'word' : ''}, el('th', {scope: 'row', textContent: name}),
                el('td', {textContent: count.toLocaleString()}), el('td', {className: 'strip'}, strip(late)),
                el('td', {textContent: signed(middle)}), el('td', {textContent: `±${within.toFixed(2)} s`}));
        })));
}

function show() {
    const none = !here.length;
    $('recordings').replaceChildren(
        el('section', {}, el('header', {}, el('h2', {textContent: 'This browser'}),
            el('button', {textContent: 'Download', disabled: none, onclick: download}), el('button', {textContent: 'Delete', disabled: none, onclick: remove})), table(here)),
        ...files.map(file => el('section', {}, el('header', {}, el('h2', {textContent: file.name}),
            el('button', {textContent: 'Close', ariaLabel: `Close ${file.name}`, onclick: () => {files.splice(files.indexOf(file), 1); show();}})), table(file.lines))));
}

function download() {
    const link = el('a', {href: URL.createObjectURL(new Blob([written(here)], {type: 'application/x-ndjson'})), download: 'nomon-presses.jsonl'});
    link.click();
    URL.revokeObjectURL(link.href);
}

async function remove() {
    if (!confirm('Delete the recordings in this browser?')) return;
    await removeKept();
    await readHere();
}

async function open(chosen) {
    $('trouble').textContent = '';
    for (const file of chosen) {
        try {
            files.push({name: file.name, lines: read(await file.text())});
        } catch {
            $('trouble').textContent = `${file.name} isn't a recording`;
        }
    }
    show();
}

async function readHere() {
    here = await kept();
    show();
}

$('open').onchange = async () => {
    await open([...$('open').files]);
    $('open').value = '';
};
addEventListener('dragover', e => e.preventDefault());
addEventListener('drop', e => {
    e.preventDefault();
    open(e.dataTransfer.files);
});
document.addEventListener('visibilitychange', () => {if (!document.hidden) readHere();});

const rest = new RestMenu([['Download', () => {if (here.length) download();}]]);
listen({surfaces: [], down: (_, time) => {if (!rest.press(time)) rest.show();}});

await readHere();
