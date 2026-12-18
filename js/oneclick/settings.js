// The keyboard offers Settings after a skipped word window with one switch,
// or ten seconds of rest with two. Space selects an option at noon. Done
// saves changes and a 20-second rest cancels them. The option clocks always
// turn at speed 3. Only the samples turn at the chosen speeds.
import {Clock, setFont, getFont} from './widgets.js';
import {theme, refresh_logo, set_look as apply_look, hand_sizes} from './theme.js';
import {ideal_wait_s, period_li} from './engine/config.mjs';
import {focusFrames} from './single-switch.mjs';

// "Always have settings clocks at a low speed (3?)".
const OPTION_SPEED = 3;
// Resting this long leaves Settings without keeping the changes.
const REST_S = 20;
const TEXT_SIZES = [28, 34, 40, 48, 56, 64];
const MIN_SPEED = 1, MAX_SPEED = 20;
// Presses land about this late until the click-delay model has learned the user's own delay.
const DEFAULT_DELAY = 0.05;

// One card per setting; up and down of the same setting share a card ("Text size" with − and +).
const SPEED = {id: 'speed', title: 'Speed', wide: true, sample: true,
        options: [{label: '−', act: s => s.set_speed(s.state.speed - 1)}, {label: '+', act: s => s.set_speed(s.state.speed + 1)}],
        value: s => 'Now: ' + s.state.speed};
function settingsCards(singleSwitch) {
    return [
        ...(singleSwitch ? timingCards('letter', 'Letter') : [SPEED]),
        {id: 'text', title: 'Text size',
            options: [{label: '−', act: s => s.step_text(-1)}, {label: '+', act: s => s.step_text(1)}],
            value: s => 'Now: ' + s.state.text},
        ...(singleSwitch ? timingCards('word', 'Word') : []),
        {id: 'clocks', title: 'Clocks', options: [{label: '', act: s => s.set_dots(!s.state.dots)}],
            value: s => 'Now: ' + (s.state.dots ? 'dots' : 'hands')},
        {id: 'font', title: 'Dyslexia-friendly font', wide: singleSwitch, options: [{label: '', act: s => s.set_font(s.state.font === 'dyslexic' ? 'regular' : 'dyslexic')}],
            value: s => s.state.font === 'dyslexic' ? 'On' : 'Off'},
        {id: 'sound', title: 'Sound', options: [{label: '', act: s => s.set_sound(!s.state.sound)}],
            value: s => s.state.sound ? 'On' : 'Off'},
        // "Options to adjust colors, contrast, dot size, etc., to adjust for individual user needs" (28 Oct).
        {id: 'colours', title: 'Colours', options: [{label: '', act: s => s.set_look(s.state.colours === 'bloom' ? 'bloom-dark' : 'bloom', s.state.contrast)}],
            value: s => 'Now: ' + (s.state.colours === 'bloom' ? 'light' : 'dark')},
        {id: 'contrast', title: 'Contrast', options: [{label: '', act: s => s.set_look(s.state.colours, !s.state.contrast)}],
            value: s => 'Now: ' + (s.state.contrast ? 'high' : 'normal')},
        {id: 'hand', title: s => s.state.dots ? 'Dot size' : 'Hand size',
            options: [{label: '−', act: s => s.step_hand(-1)}, {label: '+', act: s => s.step_hand(1)}],
            value: s => 'Now: ' + hand_sizes.find(size => size.scale === s.state.hand).name},
    ];
}

// Each speed sample turns at the selected speed. The adjustment clocks
// themselves stay at OPTION_SPEED so the user can always slow a group down.
function timingCards(group, name) {
    const speed = group + 'Speed', turns = group + 'Rotations';
    const steps = act => [-1, 1].map(step => ({label: step < 0 ? '−' : '+', act: s => act(s, step)}));
    return [
        {id: speed, title: name + ' speed', sample: true,
            options: steps((s, step) => s.set_group_speed(group, s.state[speed] + step)),
            value: s => String(s.state[speed])},
        {id: turns, title: name + ' rotations',
            options: steps((s, step) => {
                const value = Number((s.state[turns] + step * 0.25).toPrecision(12));
                if (value > 0) s.state[turns] = s.keyboard.focus[turns] = value;
            }),
            value: s => {
                const frames = Math.round(period_li[s.state[speed]] / ideal_wait_s);
                const duration = focusFrames(frames, s.state[turns]) * ideal_wait_s;
                return s.state[turns] + ' · ' + duration.toFixed(2) + ' s';
            }},
    ];
}

function make(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
}

/**
 * A canvas the size of its box, at the screen's pixel density, that Clock can draw on (as both its face
 * and its hand canvas).
 */
class Surface {
    constructor(canvas) {
        this.canvas = canvas;
        this.ctx = canvas.getContext('2d');
    }

    fit() {
        const ratio = window.devicePixelRatio || 1;
        this.w = this.canvas.clientWidth;
        this.h = this.canvas.clientHeight;
        this.canvas.width = Math.round(this.w * ratio);
        this.canvas.height = Math.round(this.h * ratio);
        this.ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    }
}

export class Settings {
    constructor(keyboard) {
        this.keyboard = keyboard;
        this.open = false;
        this.period = period_li[OPTION_SPEED];
        this.build();
        window.addEventListener('resize', () => { if (this.open) this.place(); });
    }

    /**
     * The screen: the cards go over the keys, and "Leave settings" over the Finish the word card, so the
     * message stays in sight and shows a new text size at once.
     */
    build() {
        this.panel = make('div', 'ts-panel');
        const head = make('div', 'ts-head');
        head.append(make('span', 'ts-title', 'Settings'),
            make('span', 'ts-help', this.keyboard.focus
                ? 'Press Space at noon to change a setting or select Done.'
                : 'Press Space as a hand reaches its line to change that setting. Enter selects Done.'));
        const grid = make('div', 'ts-grid');
        this.panel.append(head, grid);
        this.options = [];
        this.cards = settingsCards(!!this.keyboard.focus).map(def => {
            const card = make('div', 'ts-card' + (def.wide ? ' ts-wide' : ''));
            const surface = new Surface(make('canvas'));
            const text = make('div', 'ts-text'), title = make('b', '', typeof def.title === 'string' ? def.title : ''), value = make('span');
            text.append(title, value);
            card.append(surface.canvas, text);
            const entry = {def, card, surface, text, title, value, clocks: []};
            for (const option of def.options) {
                const clock = new Clock(surface, surface, 0, 0, 10, option.label);
                clock.highlighted = true;
                entry.clocks.push(clock);
                this.options.push({clock, act: option.act, entry});
            }
            if (def.sample) {
                // Grey, as it's only for show: nothing picks it.
                entry.sample = new Clock(surface, surface, 0, 0, 10, '');
                entry.sample.stale = true;
                entry.caption = make('span', 'ts-caption', this.keyboard.focus ? 'Sample' : 'Sample: this speed');
                card.append(entry.caption);
            }
            grid.append(card);
            return entry;
        });

        this.leave = make('div', 'ts-leave');
        const top = make('div', 'ts-leave-head');
        top.append(make('span', 'ts-title', 'Leave settings'), make('span', 'ts-badge', this.keyboard.focus ? 'Space' : '⏎ Enter'));
        const done = make('div', 'ts-done');
        this.done_surface = new Surface(make('canvas'));
        this.done_clock = new Clock(this.done_surface, this.done_surface, 0, 0, 10, '', true);
        this.done_clock.highlighted = true;
        // Share the same timing and delay correction as every other option.
        // Adding Done to the spacing calculation gives it a distinct phase.
        if (this.keyboard.focus) this.options.push({clock: this.done_clock, act: s => s.close(true)});
        this.done_text = make('div', 'ts-text');
        this.done_text.append(make('b', '', 'Done'), make('span', '', 'keeps the changes'));
        done.append(this.done_surface.canvas, this.done_text);
        this.rest = make('p', 'ts-rest');
        this.leave.append(top, done, this.rest);
        document.body.append(this.panel, this.leave);
    }

    /**
     * Puts the screen over the keys and the card, then lays out every clock in its card.
     */
    place() {
        const kb = this.keyboard, keys = document.getElementById('key_grid').getBoundingClientRect();
        Object.assign(this.panel.style, {left: keys.left + scrollX + 'px', top: keys.top + scrollY + 'px',
            width: keys.width + 'px', height: keys.height + 'px'});
        const out = kb.output_canvas.canvas.getBoundingClientRect(), card = kb.wordgrid?.card ?? kb.clockgrid.actionCard;
        const res = kb.output_canvas.screen_width / out.width;
        Object.assign(this.leave.style, {left: out.left + scrollX + card.x / res + 'px', top: out.top + scrollY + card.y / res + 'px',
            width: card.width / res + 'px', height: card.height / res + 'px'});
        this.cards.forEach(entry => entry.surface.fit());
        // One size for every clock, from a one-column card.
        const one = this.cards.find(entry => !entry.def.wide).surface;
        const R = Math.max(12, Math.min(one.h * (theme.dot ? 0.25 : 0.2), one.w * (kb.focus ? 0.078 : 0.1), 40));
        for (const entry of this.cards) {
            const w = entry.surface.w, h = entry.surface.h;
            const y = theme.dot ? h / 2 : h / 2 - R * 0.55, pitch = R * 2.9;
            entry.clocks.forEach((clock, i) => {
                clock.set_position(R * 1.5 + i * pitch, y, R);
                clock.label_pos = theme.dot ? 'inside' : 'below';
            });
            entry.text.style.left = R * 1.5 + (entry.clocks.length - 1) * pitch + R * 1.7 + 'px';
            if (entry.sample) {
                entry.sample.set_position(w - R * 1.6, kb.focus ? h / 2 - 7 : y, R);
                entry.sample.label_pos = 'inside';
                if (kb.focus) {
                    entry.caption.style.right = R * 1.6 + 'px';
                    entry.caption.style.top = h / 2 + R * 1.2 + 2 + 'px';
                } else entry.caption.style.right = R * 3.1 + 'px';
            }
        }
        this.done_surface.fit();
        const r = Math.min(this.done_surface.h * 0.32, 26);
        this.done_clock.set_position(r * 1.3, this.done_surface.h / 2, r);
        this.done_text.style.left = r * 2.9 + 'px';
        this.render_values();
    }

    /**
     * Opens Settings, remembering how everything was so resting can put it back.
     */
    show() {
        this.initial = this.read();
        this.state = {...this.initial};
        this.open = true;
        this.t0 = this.last_press = performance.now() / 1000;
        this.panel.classList.add('ts-open');
        this.leave.classList.add('ts-open');
        this.place();
        this.raf = requestAnimationFrame(() => this.frame());
    }

    read() {
        const kb = this.keyboard, box = document.getElementById('output_textbox');
        const px = parseFloat(getComputedStyle(box).fontSize) || 40;
        const text = TEXT_SIZES.reduce((a, b) => Math.abs(b - px) < Math.abs(a - px) ? b : a);
        return {speed: kb.rotate_index, ...kb.switch_timing(), text, dots: !!theme.dot, font: getFont(), sound: !!kb.audio_checkbox?.checked,
            colours: theme.name, contrast: !!theme.contrast, hand: theme.hand_scale};
    }

    render_values() {
        for (const entry of this.cards) {
            // A title can follow the settings ("Dot size" for dots, "Hand size" for hands).
            if (typeof entry.def.title === 'function') entry.title.textContent = entry.def.title(this);
            entry.value.textContent = entry.def.value(this);
        }
    }

    // Where option i's hand is, as a fraction of a turn from its line (0 = at the line).
    frac(i, t) {
        const x = (t - this.t0) / this.period + i / this.options.length;
        return x - Math.floor(x);
    }

    frame() {
        if (!this.open) return;
        const t = performance.now() / 1000;
        for (const entry of this.cards) {
            entry.surface.ctx.clearRect(0, 0, entry.surface.w, entry.surface.h);
        }
        const ds = this.done_surface;
        ds.ctx.clearRect(0, 0, ds.w, ds.h);
        this.options.forEach((option, i) => {
            option.clock.angle = -Math.PI / 2 + 2 * Math.PI * this.frac(i, t);
            option.clock.draw_face();
            option.clock.draw_hand(false);
        });
        for (const entry of this.cards) {
            if (!entry.sample) continue;
            const turn = (t - this.t0) / period_li[this.state[entry.def.id]];
            entry.sample.angle = -Math.PI / 2 + 2 * Math.PI * (turn - Math.floor(turn));
            entry.sample.draw_face();
            entry.sample.draw_hand(false);
        }
        if (!this.keyboard.focus) {
            const turn = (t - this.t0) / this.period + 0.5;
            this.done_clock.angle = -Math.PI / 2 + 2 * Math.PI * (turn - Math.floor(turn));
            this.done_clock.draw_face();
            this.done_clock.draw_hand(false);
        }
        const left = REST_S - (t - this.last_press);
        if (left <= 0) {
            this.close(false);
            return;
        }
        this.rest.textContent = 'Or rest for ' + REST_S + ' seconds to go back without the changes: ' + Math.ceil(left) + ' s.';
        this.raf = requestAnimationFrame(() => this.frame());
    }

    /**
     * Space: the option whose hand is nearest its line, allowing for the user's usual delay, changes.
     */
    on_press() {
        this.keyboard.play_audio(false);
        const t = performance.now() / 1000, model = this.keyboard.engine_snapshot?.delay_model;
        const delay = model && model.n_samples >= 3 ? model.mu : DEFAULT_DELAY;
        this.last_press = t;
        let chosen = null, distance = Infinity;
        this.options.forEach((option, i) => {
            const f = this.frac(i, t), late = (f < 0.5 ? f : f - 1) * this.period;
            if (Math.abs(late - delay) < distance) {
                distance = Math.abs(late - delay);
                chosen = option;
            }
        });
        chosen.act(this);
        if (!this.open) return;
        this.render_values();
        const card = chosen.entry.card;
        card.classList.add('ts-hit');
        setTimeout(() => card.classList.remove('ts-hit'), 400);
    }

    // Enter: Done, keeping the changes.
    on_enter() {
        this.keyboard.play_audio(true);
        this.close(true);
    }

    close(keep) {
        if (!this.open) return;
        this.open = false;
        cancelAnimationFrame(this.raf);
        if (!keep) {
            const was = this.initial;
            if (this.keyboard.focus) {
                this.set_group_speed('letter', was.letterSpeed);
                this.set_group_speed('word', was.wordSpeed);
                this.keyboard.focus.letterRotations = was.letterRotations;
                this.keyboard.focus.wordRotations = was.wordRotations;
            } else this.set_speed(was.speed);
            this.set_text(was.text);
            this.set_dots(was.dots);
            this.set_font(was.font);
            this.set_sound(was.sound);
            this.set_look(was.colours, was.contrast);
            this.set_hand(was.hand);
        } else {
            // Clocks, font, colours, contrast and dot size stay as chosen if the page reloads.
            const url = new URL(location.href);
            this.keyboard.save_timing(url);
            url.searchParams.set('clock', theme.dot ? 'dot' : 'hands');
            if (getFont() === 'dyslexic') url.searchParams.set('font', 'dyslexic'); else url.searchParams.delete('font');
            url.searchParams.set('theme', theme.name);
            if (theme.contrast) url.searchParams.set('contrast', 'high'); else url.searchParams.delete('contrast');
            const size = hand_sizes.find(size => size.scale === theme.hand_scale);
            if (size.scale !== 1) url.searchParams.set('hand', size.name); else url.searchParams.delete('hand');
            history.replaceState(null, '', url);
        }
        this.panel.classList.remove('ts-open');
        this.leave.classList.remove('ts-open');
        // The rest that offers Settings starts again from now.
        this.keyboard.note_press();
    }

    set_speed(speed) {
        speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
        this.state.speed = speed;
        if (this.keyboard.rotate_index !== speed) this.keyboard.change_speed(speed);
    }

    set_group_speed(group, speed) {
        speed = Math.min(MAX_SPEED, Math.max(MIN_SPEED, speed));
        const key = group + 'Speed';
        if (this.state[key] === speed) return;
        this.state[key] = speed;
        this.keyboard.change_speed(speed, group + 's');
    }

    step_text(step) {
        const i = TEXT_SIZES.indexOf(this.state.text);
        this.set_text(TEXT_SIZES[Math.min(TEXT_SIZES.length - 1, Math.max(0, i + step))]);
    }

    set_text(px) {
        this.state.text = px;
        document.getElementById('output_textbox').style.fontSize = px + 'px';
    }

    // Hands or dots: the keyboard is laid out again in the new style behind the cards.
    set_dots(on) {
        this.state.dots = on;
        if (!!theme.dot === on) return;
        theme.dot = on;
        refresh_logo();
        this.keyboard.displayWindowSize();
        if (this.open) this.place();
    }

    set_font(font) {
        this.state.font = font;
        if (getFont() === font) return;
        setFont(font);
        document.documentElement.classList.toggle('theme-dyslexic', font === 'dyslexic');
        // The top bar's switch and the hidden menu follow, without the menu's reload.
        const box = document.querySelector('.theme-switch input');
        if (box) box.checked = font === 'dyslexic';
        const menu = document.getElementById('font_dropdown');
        if (menu) menu.value = font;
        const redraw = () => {
            this.keyboard.displayWindowSize();
            if (this.open) this.place();
        };
        if (font === 'dyslexic') document.fonts.load("20px 'OpenDyslexic'").then(redraw, redraw);
        else redraw();
    }

    set_sound(on) {
        this.state.sound = on;
        if (this.keyboard.audio_checkbox) this.keyboard.audio_checkbox.checked = on;
    }

    // Light or dark colours, and high contrast or not: the whole screen is drawn again in the new look.
    set_look(colours, high) {
        this.state.colours = colours;
        this.state.contrast = high;
        if (theme.name === colours && !!theme.contrast === high) return;
        apply_look(colours, high);
        this.redraw();
    }

    step_hand(step) {
        const i = hand_sizes.findIndex(size => size.scale === this.state.hand);
        this.set_hand(hand_sizes[Math.min(hand_sizes.length - 1, Math.max(0, i + step))].scale);
    }

    // The moving dot (or the hand) gets bigger or smaller everywhere, the option clocks too.
    set_hand(scale) {
        this.state.hand = scale;
        if (theme.hand_scale === scale) return;
        theme.hand_scale = scale;
        this.redraw();
    }

    redraw() {
        this.keyboard.displayWindowSize();
        if (this.open) this.place();
    }
}
