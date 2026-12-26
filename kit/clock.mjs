// Draws a clock: a ring, a mark at noon, a hand, and a label inside or beside it.
const SVG = 'http://www.w3.org/2000/svg';

function shape(parent, name, attributes) {
    const el = parent.appendChild(document.createElementNS(SVG, name));
    for (const [key, value] of Object.entries(attributes)) el.setAttribute(key, value);
    return el;
}

const ruler = document.createElement('canvas').getContext('2d');
ruler.font = '600 100px system-ui, -apple-system, "Segoe UI", sans-serif'; // as in kit.css

export class Clock {
    // kind: 'letter' or 'word', which sets the color
    constructor(parent, {label = '', kind = 'letter', beside = false} = {}) {
        this.el = parent.appendChild(document.createElement('div'));
        this.el.className = `clock ${kind}` + (beside ? ' beside' : '');
        const svg = shape(this.el, 'svg', {viewBox: '-54 -54 108 108', 'aria-hidden': 'true'});
        shape(svg, 'circle', {class: 'ring', r: 44});
        shape(svg, 'path', {class: 'noon', d: 'M0-52V-34'});
        this.hand = shape(svg, 'g', {class: 'hand'});
        shape(this.hand, 'path', {d: 'M0-30V-44'});
        shape(this.hand, 'circle', {cy: -44, r: 7});
        this.text = this.el.appendChild(document.createElement('span'));
        this.label = label;
    }

    set label(text) {
        this.text.textContent = text;
        // Wide words are set smaller, to stay inside
        this.el.style.setProperty('--wide', Math.max(1, ruler.measureText(text).width / 100));
    }

    // turn: from 0 at noon to 1
    draw(turn) { this.hand.setAttribute('transform', `rotate(${(turn * 360).toFixed(2)})`); }

    // Shows how well a press fits this clock, from 0 to 1, then fades
    flash(strength) {
        this.el.animate([{'--lit': strength}, {'--lit': 0}], {duration: 700, easing: 'ease-out'});
    }
}
