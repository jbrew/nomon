// Shows a keyboard from another site, or from a teammate's branch, with its settings above it. The settings are in
// prototypes.json: each option adds to the keyboard's address, or gives another page to add to, or replaces it.
import {freeKeys} from '../kit/switches.mjs';

const WIDTH = 760; // pixels that these keyboards need across

const params = new URLSearchParams(location.search), root = new URL('../', location.href);
const {name, address, settings} = (await (await fetch(new URL('prototypes.json', root))).json()).find(p => p.id === params.get('name'));
const frame = document.querySelector('iframe');
document.title = document.querySelector('h1').textContent = frame.title = name;

const selects = settings.map(({id, name, options}) => {
    const label = document.querySelector('.bar').appendChild(document.createElement('label')), select = document.createElement('select');
    label.append(`${name} `, select);
    for (const option of options) select.add(new Option(option.name, option.value));
    select.onchange = () => {
        params.set(id, select.value);
        history.replaceState(null, '', `?${params}`);
        show();
    };
    return select;
});

function show() {
    const chosen = settings.map(({id, options}) => options.find(({value}) => value === params.get(id)) ?? options[0]);
    // An option that replaces the address has the first of every other setting
    const other = chosen.findIndex(option => option.address);
    selects.forEach((select, i) => {
        select.disabled = other >= 0 && i !== other;
        select.value = (select.disabled ? settings[i].options[0] : chosen[i]).value;
    });
    const url = new URL(other >= 0 ? chosen[other].address : chosen.find(({page}) => page)?.page ?? address, root);
    if (other < 0) for (const {query} of chosen) for (const [key, value] of new URLSearchParams(query)) url.searchParams.set(key, value);
    // Replaced, so that the browser's Back button leaves this page
    frame.contentWindow.location.replace(url);
}

// A narrower window shows the keyboard smaller
function fit() {
    const scale = Math.min(1, innerWidth / WIDTH);
    Object.assign(frame.style, {width: `${100 / scale}%`, height: `${100 / scale}%`, transform: `scale(${scale})`});
}
addEventListener('resize', fit);
fit();

// The keyboard gets the switches as soon as it is there, and again after a setting changes
frame.onload = () => {if (!document.activeElement.matches('a, select')) frame.focus();};
freeKeys();
addEventListener('keydown', e => {
    if ([' ', 'Enter'].includes(e.key) && !e.target.closest?.('a, select')) {
        e.preventDefault();
        frame.focus();
    }
});
show();
