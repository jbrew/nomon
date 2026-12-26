// The parts of a page that settings and switches need, without a browser. expectations.mjs has the whole pages in one.
import {test, beforeEach} from 'node:test';
import assert from 'node:assert/strict';
import {choice, speedSetting} from '../../kit/settings.mjs';
import {listen} from '../../kit/switches.mjs';

const page = new EventTarget(), elements = {};
globalThis.addEventListener = page.addEventListener.bind(page);
globalThis.location = {};
globalThis.history = {replaceState: (state, title, address) => {location.search = address;}};
globalThis.document = {
    body: {dataset: {}}, getElementById: id => elements[id] ??= {},
    querySelector: selector => elements[selector] ??= {options: ['1', 'long', '2'].map(value => ({value}))},
};
beforeEach(() => {
    location.search = '';
    for (const id of Object.keys(elements)) delete elements[id];
});

const NAME = 'select[name=switches]';

test('a setting is what the address says, or the first option', () => {
    assert.equal(choice('switches'), '1');
    location.search = '?switches=long';
    assert.equal(choice('switches'), 'long');
    location.search = '?switches=7';
    assert.equal(choice('switches'), '1');
});

test('changing a setting puts it in the address, beside the others, and leaves the page', () => {
    const changes = [];
    location.search = '?speed=4';
    choice('switches', value => changes.push(value));
    elements[NAME].value = '2';
    elements[NAME].onchange();
    assert.deepEqual(changes, ['2']);
    assert.equal(location.search, '?speed=4&switches=2');
});

test('the speed goes from 1 to 20, and its buttons say when there is no more', () => {
    let changes = 0;
    location.search = '?speed=19';
    const speed = speedSetting(2, () => changes++);
    elements.faster.onclick();
    elements.faster.onclick();
    assert.equal(speed.value, 20);
    assert.deepEqual([elements.speed.textContent, elements.faster.disabled, elements.slower.disabled], [20, true, false]);
    speed.by(-30);
    assert.deepEqual([speed.value, elements.slower.disabled, location.search, changes], [1, true, '?speed=1', 3]);
});

test('an automatic speed goes up and down from what suits the person', () => {
    location.search = '';
    const speed = speedSetting(0, () => {}, {isAuto: true}), shown = () => elements.speed.textContent;
    assert.equal(shown(), 'auto');
    speed.by(2);
    assert.deepEqual([shown(), location.search], ['+2', '?speed=2']);
    speed.by(-3);
    assert.deepEqual([shown(), location.search], ['−1', '?speed=-1']);
    location.search = '?speed=20';
    assert.equal(speedSetting(0, () => {}, {isAuto: true}).value, 0, 'more than there is');
});

const event = (type, properties = {}) => Object.assign(new Event(type, {cancelable: true}), properties);
const heard = options => {
    const calls = [], stop = listen({surfaces: [], down: which => calls.push(`down ${which}`), up: which => calls.push(`up ${which}`), cancel: which => calls.push(`cancel ${which}`), ...options});
    return {calls, stop};
};

test('Space and Enter are switches, and holding one is a single press', () => {
    const {calls, stop} = heard({count: 2});
    for (const key of [' ', 'Enter']) {
        const down = event('keydown', {key});
        page.dispatchEvent(down);
        assert.ok(down.defaultPrevented, 'the page would scroll');
        page.dispatchEvent(event('keydown', {key, repeat: true}));
        page.dispatchEvent(event('keyup', {key}));
    }
    stop();
    assert.deepEqual(calls, ['down 0', 'up 0', 'down 1', 'up 1']);
});

test('a press is canceled when the window loses the keys, or when other switches are chosen', () => {
    const {calls, stop} = heard({});
    page.dispatchEvent(event('keydown', {key: ' '}));
    assert.equal(document.body.dataset.down, 0);
    page.dispatchEvent(event('blur'));
    page.dispatchEvent(event('keyup', {key: ' '}));
    page.dispatchEvent(event('keydown', {key: ' '}));
    stop();
    page.dispatchEvent(event('keyup', {key: ' '}));
    assert.deepEqual(calls, ['down 0', 'cancel 0', 'down 0', 'cancel 0']);
    assert.ok(!('down' in document.body.dataset));
});

test('a control gives the keys back after a mouse, and keeps them after Tab', () => {
    const {stop} = heard({}), control = {closest: () => control};
    let blurs = 0;
    document.activeElement = {blur: () => blurs++};
    const use = () => {
        const click = event('click');
        Object.defineProperty(click, 'target', {value: control});
        page.dispatchEvent(click);
    };
    page.dispatchEvent(event('pointerdown'));
    use();
    assert.equal(blurs, 1);
    page.dispatchEvent(event('keydown', {key: 'Tab'}));
    use();
    assert.equal(blurs, 1);
    page.dispatchEvent(event('keydown', {key: 'Escape'}));
    assert.equal(blurs, 2);
    stop();
});
