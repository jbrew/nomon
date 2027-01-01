// Shows a keyboard from another site, or from a teammate's branch, with its settings above it. The settings are in
// prototypes.json: each option adds to the keyboard's address, or gives another page to add to, or replaces it.
import {freeKeys} from '../kit/switches.mjs';

const WIDTH = 760; // pixels that these keyboards need across

const params = new URLSearchParams(location.search), root = new URL('../', location.href);
const {id: keyboard, name, address, settings} = (await (await fetch(new URL('prototypes.json', root))).json()).find(p => p.id === params.get('name'));
const frame = document.querySelector('iframe'), trouble = document.querySelector('output');
document.title = document.querySelector('h1').textContent = frame.title = name;

const selects = settings.map(({id, name, options}) => {
    const label = document.querySelector('.bar').appendChild(document.createElement('label')), select = document.createElement('select');
    label.append(`${name} `, select);
    for (const option of options) select.add(new Option(option.name, option.value));
    select.onchange = () => change(id, select.value);
    return select;
});

function change(setting, value) {
    trouble.textContent = '';
    params.set(setting, value);
    history.replaceState(null, '', `?${params}`);
    show();
}

// A model that can't run gives its place to the usual one, and says why. Nomon has only one, which says when it can't be reached.
addEventListener('message', ({data, origin}) => {
    if (origin !== location.origin || typeof data.trouble !== 'string') return;
    const model = settings.find(({id}) => id === 'model');
    if (model) change('model', model.options[0].value);
    trouble.textContent = data.trouble;
});

let url; // of the keyboard

function show() {
    const chosen = settings.map(({id, options}) => options.find(({value}) => value === params.get(id)) ?? options[0]);
    // An option that replaces the address has the first of every other setting
    const other = chosen.findIndex(option => option.address);
    selects.forEach((select, i) => {
        select.disabled = other >= 0 && i !== other;
        select.value = (select.disabled ? settings[i].options[0] : chosen[i]).value;
    });
    document.querySelector('[data-key=Enter]').hidden = chosen.find((_, i) => settings[i].id === 'switches')?.value !== '2';
    url = new URL(other >= 0 ? chosen[other].address : chosen.find(({page}) => page)?.page ?? address, root);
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

// On a touch screen, these buttons press the keys that the keyboard waits for. A script in the keyboard's page presses them,
// because a link that a key opens there would otherwise start from this page's address.
const PRESSER = `addEventListener('message', ({data, origin}) => {
    if (origin === location.origin && data.press) document.body.dispatchEvent(new KeyboardEvent(data.press, {...data, bubbles: true, cancelable: true}));
});`;
for (const button of document.querySelectorAll('[data-key]')) {
    const {key} = button.dataset, {code, keyCode} = {' ': {code: 'Space', keyCode: 32}, Enter: {code: 'Enter', keyCode: 13}}[key];
    const send = type => {
        button.classList.toggle('down', type === 'keydown');
        frame.contentWindow.postMessage({press: type, key, code, keyCode}, location.origin);
    };
    button.addEventListener('pointerdown', e => {
        e.preventDefault();
        button.setPointerCapture(e.pointerId);
        frame.focus();
        send('keydown');
    });
    for (const end of ['pointerup', 'pointercancel']) button.addEventListener(end, () => send('keyup'));
    // freeKeys would take the focus from the keyboard
    button.addEventListener('click', e => e.stopPropagation());
}

// What the buttons in a keyboard do that would show another one, under this one's name and settings or in a new tab
const visit = other => () => {location.href = `?name=${other}`;};
const BUTTONS = {
    nomon: {'#send_button': visit('rowcol')},
    quickclick: {'#send_button': visit('rowcol'), '#switch-bar a': () => change('switches', '2'), '.cta-btn': show}, // the last is in the demo
    rowcol: {'#send_button': visit('nomon'), '#session_button': () => change('keys', params.get('keys') === 'emoji' ? 'letters' : 'emoji')},
};

frame.onload = () => {
    // The keyboard gets the switches as soon as it is there, and again after a setting changes
    if (!document.activeElement.matches('a, select')) frame.focus();
    if (url.origin !== location.origin) return;
    const page = frame.contentDocument;
    page.head.appendChild(page.createElement('script')).textContent = PRESSER;
    // The browser gets every key but the switches, and a switch that stays down is one press
    frame.contentWindow.addEventListener('keydown', e => {
        const isSwitch = [' ', 'Enter'].includes(e.key) && !e.metaKey && !e.ctrlKey && !e.altKey;
        if (isSwitch && !e.repeat) return;
        e.stopImmediatePropagation();
        if (isSwitch) e.preventDefault();
    }, true);
    page.addEventListener('click', e => {
        const button = Object.keys(BUTTONS[keyboard]).find(selector => e.target.closest(selector));
        if (!button) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        BUTTONS[keyboard][button]();
    }, true);
    // Starting a session needs an account at the lab
    if (keyboard === 'quickclick') page.head.insertAdjacentHTML('beforeend', '<style>#session_button {display: none !important}</style>');
};
freeKeys();
addEventListener('keydown', e => {
    if ([' ', 'Enter'].includes(e.key) && !e.target.closest?.('a, select')) {
        e.preventDefault();
        frame.focus();
    }
});
show();
