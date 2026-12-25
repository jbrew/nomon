// Listens to one or two switches: Space and Enter, or touches on two parts of the page. A mouse isn't a switch.
// Calls down(which, time) and up(which, time, seconds pressed), with which 0 or 1 and times as in now().

export const now = () => performance.now() / 1000;

const KEYS = {' ': 0, Enter: 1};

export function listen({down = () => {}, up = () => {}, count = 1, surfaces = [document.body]}) {
    const since = [null, null], stop = new AbortController(), options = {signal: stop.signal, passive: false};
    // A press's own time stamp, which is not delayed by drawing
    const at = event => event.timeStamp / 1000;
    const press = (which, event) => {
        if (since[which] !== null) return;
        since[which] = at(event);
        down(which, since[which]);
    };
    const release = (which, event) => {
        if (since[which] === null) return;
        const start = since[which];
        since[which] = null;
        up(which, at(event), at(event) - start);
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
        for (const type of ['pointerup', 'pointercancel']) surface.addEventListener(type, e => release(i, e), options);
        surface.addEventListener('contextmenu', e => {if (since[i] !== null) e.preventDefault();}, options);
    });
    addEventListener('blur', e => since.forEach((_, i) => release(i, e)), options);
    return () => stop.abort();
}
