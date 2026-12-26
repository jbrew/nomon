// Lets one switch choose among things on the page: each gets a clock, and a press picks the one nearest to noon.
import {Clock} from './clock.mjs';
import {lateness} from './timing.mjs';
import {now, showKey} from './switches.mjs';

const TURN = 4.4, LEAD = 1, REST = 20, LEAVE = 20;
const NOTICE = 1.2; // seconds after the bar comes up in which a press was aimed at the page

export class ClockMenu {
    // items: [{place, choose}], with place the element that gets the clock and choose what happens
    constructor(items) {
        this.items = items.map(({place, choose}) => ({clock: new Clock(place, {kind: 'word'}), choose}));
        this.stop();
    }

    // lead: seconds until the first clock is at noon
    start(time = now(), lead = LEAD) {
        this.running = true;
        this.since = time;
        this.period = Math.max(TURN, this.items.length * 0.36);
        this.items.forEach((item, i) => {
            item.noon = time + lead + i / this.items.length * this.period;
            item.clock.el.hidden = false;
        });
        const draw = () => {
            if (!this.running) return;
            for (const {clock, noon} of this.items) clock.draw((now() - noon) / this.period);
            requestAnimationFrame(draw);
        };
        draw();
    }

    stop() {
        this.running = false;
        for (const {clock} of this.items) clock.el.hidden = true;
    }

    press(time) {
        // A press made before the clocks could be read was meant for whatever was here before
        if (!this.running || time < this.since + 0.4) return;
        // None counts before its first noon, so a press that comes too soon is for the first and never for the last
        const far = ({noon}) => Math.abs((time < noon ? time - noon : lateness(time, noon, this.period)) - 0.03);
        const item = this.items.reduce((best, other) => far(other) < far(best) ? other : best);
        this.stop();
        item.choose();
    }
}

// A row of buttons with clocks. Mouse and touch can use the buttons too.
export function buttonRow(parent, choices) {
    const items = choices.map(([label, choose]) => {
        const button = parent.appendChild(document.createElement('button')), text = document.createElement('span');
        button.className = 'choice';
        text.textContent = label;
        button.onclick = () => choose(button);
        button.append(text);
        return {place: button, choose: () => choose(button)};
    });
    return new ClockMenu(items);
}

// The choice that leaves the page, by its back link
export function leaving() {
    const back = document.querySelector('.bar .back');
    return [back.getAttribute('aria-label'), () => {location.href = back.href;}];
}

// What a game ends with: another round, a copy of the result, and leaving
export function endMenu(parent, again, result) {
    const menu = buttonRow(parent, [again, ['Copy', async button => {
        const text = button.querySelector('span');
        text.textContent = await navigator.clipboard.writeText(result()).then(() => 'Copied', () => "Can't copy");
        setTimeout(() => {text.textContent = 'Copy';}, 2000);
        menu.start();
    }], leaving()]);
    return menu;
}

// After a rest, a bar of choices comes up at the bottom of the page and the rest of it fades, so that everything can be reached with one switch.
// It goes away after a press, and after a longer rest until the next press. choices: [[label, what it does], ...]
export class RestMenu {
    constructor(choices) {
        this.bar = document.body.appendChild(document.createElement('div'));
        this.bar.className = 'rest';
        this.bar.hidden = true;
        showKey(this.bar.appendChild(Object.assign(document.createElement('kbd'), {className: 'key word'})), 0);
        this.menu = buttonRow(this.bar, [['Go on', () => {}], ...choices, leaving()].map(([label, choose]) => [label, button => {
            this.close();
            choose(button);
        }]));
        this.used = false;
        setInterval(() => {
            if ('down' in document.body.dataset) this.last = now(); // a switch that is held isn't at rest
            const quiet = now() - this.last;
            if (this.used && !this.paused?.() && !this.open && quiet > REST) this.show();
            else if (this.open && quiet > REST + LEAVE) {
                this.close();
                this.used = false;
            }
        }, 250);
        addEventListener('keydown', e => {if (e.key === 'Escape' && this.open) this.close();});
    }

    get open() { return !this.bar.hidden; }

    show() {
        this.bar.hidden = false;
        document.body.classList.add('resting');
        this.menu.start(now(), NOTICE + 1);
    }

    close() {
        this.bar.hidden = true;
        document.body.classList.remove('resting');
        this.menu.stop();
        this.last = now();
    }

    // Call for each press. True means that the press was for the menu.
    press(time) {
        this.last = time;
        this.used = true;
        if (!this.open) return false;
        if (time < this.menu.since + NOTICE) {
            this.close();
            return false;
        }
        this.menu.press(time);
        return true;
    }
}
