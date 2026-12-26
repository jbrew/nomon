// Lists the prototypes of one kind, and lets one switch choose among them
import {ClockMenu} from './menu.mjs';
import {listen} from './switches.mjs';

const root = new URL('../', import.meta.url);

export async function showPrototypes(kind) {
    const list = document.getElementById('list');
    const prototypes = (await (await fetch(new URL('prototypes.json', root))).json()).filter(p => p.kind === kind);
    const make = (parent, name, properties) => parent.appendChild(Object.assign(document.createElement(name), properties));

    const cards = prototypes.map(({id, name, description, open, source, by}) => {
        const card = make(list, 'li', {}), href = new URL(open, root).href;
        make(make(card, 'a', {href, tabIndex: -1, ariaHidden: true}), 'img', {src: new URL(`pictures/${id}.webp`, root).href, alt: '', loading: 'lazy'});
        const line = make(card, 'div', {className: 'name'});
        make(make(line, 'h2', {}), 'a', {href, textContent: name});
        if (by) make(line, 'a', {href: new URL(`about/#${id}`, root).href, textContent: 'About', ariaLabel: `About ${name}`});
        make(line, 'a', {href: source, textContent: 'Source', ariaLabel: `Source of ${name}`});
        if (description) make(card, 'p', {textContent: description});
        return card;
    });

    // The first press of a switch gives every prototype on the page a clock, and the next one chooses
    let menu = null;
    listen({surfaces: [], down: (_, time) => {
        if (menu) return menu.press(time);
        const columns = Math.max(1, Math.round(Math.sqrt(cards.length * innerWidth / innerHeight * 0.8)));
        document.body.classList.add('switching');
        list.style.setProperty('--columns', columns);
        scrollTo(0, 0);
        const links = [...document.querySelectorAll('.bar a:not([aria-current])')];
        const places = [...cards.map((card, i) => [card, new URL(prototypes[i].open, root).href]), ...links.map(link => [link, link.href])];
        menu = new ClockMenu(places.map(([place, address]) => ({place, choose: () => {location.href = address;}})));
        menu.start();
    }});
    const leave = () => {
        if (!menu) return;
        menu.items.forEach(({clock}) => clock.el.remove());
        menu.stop();
        menu = null;
        document.body.classList.remove('switching');
    };
    addEventListener('pointermove', leave);
    addEventListener('keydown', e => {if (e.key === 'Escape') leave();});
    // Coming back with the browser's Back button
    addEventListener('pageshow', e => {if (e.persisted) location.reload();});
}
