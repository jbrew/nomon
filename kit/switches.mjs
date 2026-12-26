// Listens to one or two switches: Space and Enter, or touches on two parts of the page. A mouse isn't a switch.
// Calls down(which, time) and up(which, time, seconds pressed), with which 0 or 1 and times as in now(). When the page
// loses a press before its end, it calls cancel(which) in place of up.

export const now = () => performance.now() / 1000;

const KEYS = {' ': 0, Enter: 1};

export function listen({down = () => {}, up = () => {}, cancel = () => {}, count = 1, surfaces = [document.body]}) {
    const since = [null, null], stop = new AbortController(), options = {signal: stop.signal, passive: false};
    // A press's own time stamp, which is not delayed by drawing
    const at = event => event.timeStamp / 1000;
    const press = (which, event) => {
        if (since[which] !== null) return;
        since[which] = at(event);
        document.body.dataset.down = which;
        down(which, since[which]);
    };
    const end = which => {
        const start = since[which];
        since[which] = null;
        delete document.body.dataset.down;
        return start;
    };
    const release = (which, event) => {
        if (since[which] === null) return;
        const seconds = at(event) - end(which);
        up(which, at(event), seconds);
    };
    const lose = which => {
        if (since[which] === null) return;
        end(which);
        cancel(which);
    };
    const which = event => event.key in KEYS && KEYS[event.key] < count && !event.target.closest?.('a, button, select, input, [contenteditable]') ? KEYS[event.key] : null;
    addEventListener('keydown', e => {
        if (which(e) === null) return;
        e.preventDefault();
        if (!e.repeat) press(which(e), e);
    }, options);
    addEventListener('keyup', e => {if (e.key in KEYS) release(KEYS[e.key], e);}, options);
    surfaces.forEach((surface, i) => {
        surface.style.touchAction = 'none';
        surface.addEventListener('pointerdown', e => {
            if (e.pointerType === 'mouse' || e.target.closest('a, button, select, input, label, .field')) return;
            e.preventDefault();
            surface.setPointerCapture(e.pointerId);
            press(i, e);
        }, options);
        surface.addEventListener('pointerup', e => release(i, e), options);
        surface.addEventListener('pointercancel', () => lose(i), options);
        surface.addEventListener('contextmenu', e => {if (since[i] !== null) e.preventDefault();}, options);
    });
    addEventListener('blur', () => since.forEach((_, i) => lose(i)), options);
    freeKeys();
    return () => {
        since.forEach((_, i) => lose(i));
        stop.abort();
    };
}

// After a mouse or a finger has used a button or a menu, the keys are for the switches. Someone who got there with Tab stays there
// until they press Escape.
export function freeKeys() {
    if (byPointer !== null) return;
    byPointer = false;
    addEventListener('pointerdown', () => {byPointer = true;}, true);
    addEventListener('keydown', e => {
        if (e.key === 'Tab') byPointer = false;
        if (e.key === 'Escape') document.activeElement.blur();
    }, true);
    for (const [type, controls] of [['click', 'a, button'], ['change', 'select, input']]) {
        addEventListener(type, e => {if (byPointer && e.target.closest?.(controls)) document.activeElement.blur();});
    }
}

let byPointer = null; // whether a pointer was used after the last Tab, and null before the page listens

// Writes on a <kbd> what to press, which on a touch screen is the part of the page that it is on
export function showKey(kbd, which, {long = false} = {}) {
    const isTouch = matchMedia('(pointer: coarse)').matches;
    kbd.dataset.switch = which;
    kbd.textContent = isTouch ? long ? 'Hold' : 'Tap' : `${long ? 'Hold ' : ''}${['Space', 'Enter'][which]}`;
}
