import {Clock} from './widgets.js';
import {CLOCK_IDS} from './engine/index.mjs';

function choice(group, label) {
    return `<div class="choice" data-group="${group}">
        <svg viewBox="0 0 100 100" aria-hidden="true">
            <circle cx="50" cy="50" r="44" fill="none" stroke="currentColor" stroke-width="5" opacity=".35"/>
            <path d="M50 4V26" stroke="currentColor" stroke-width="7" stroke-linecap="round"/>
            <g class="hand" fill="currentColor">
                <path d="M50 50V9" stroke="currentColor" stroke-width="6" stroke-linecap="round"/>
                <circle cx="50" cy="7" r="7"/><circle cx="50" cy="50" r="6"/>
            </g>
        </svg><span>${label}</span></div>`;
}

// The chooser never feeds timing samples to the language model. Only the
// target presses go to the existing letter or word selection path.
export class SingleSwitch {
    constructor(keyboard, params) {
        this.keyboard = keyboard;
        this.group = null;
        const seconds = Number(params.get('groupSeconds'));
        this.period = seconds >= 1 && seconds <= 12 ? seconds : 3;
        this.bar = document.createElement('section');
        this.bar.id = 'switch-bar';
        this.bar.innerHTML = choice('letters', 'Alphabet') + choice('words', 'Words') +
            '<div class="guide"><strong role="status">Loading keyboard...</strong><small></small></div>' +
            '<a>Two switches</a>';
        const url = new URL(location.href);
        url.searchParams.delete('switch');
        this.bar.querySelector('a').href = url;
        this.choices = [...this.bar.querySelectorAll('.choice')];
        this.hands = [...this.bar.querySelectorAll('.hand')];
        this.title = this.bar.querySelector('strong');
        this.hint = this.bar.querySelector('small');
        document.getElementById('top_bar_bottom').after(this.bar);
        window.addEventListener('blur', () => this.reset());
    }

    reset() {
        this.group = null;
        this.waiting = false;
        this.start = this.keyboard.now();
    }

    // Start a quarter turn before Alphabet reaches noon.
    turn(now) {
        return (now - this.start) / this.period - 0.25;
    }

    offerWords() {
        const s = this.keyboard.engine_snapshot;
        // Keep the chooser stable while a request is in flight.
        return !s.word_response_complete || s.valid_word_indices.some(id =>
            id !== CLOCK_IDS.undo || s.observations.length || s.typed_versions.length);
    }

    selectionDeadline(group, now) {
        const k = this.keyboard;
        const period = this.settings ? k.settings.period : k.engine_snapshot[group].period;
        return now + Math.max(group === 'letters' && !this.settings ? 10 : 6, 3 * period);
    }

    activate(group, now) {
        const k = this.keyboard;
        this.group = group;
        if (this.settings) k.settings.note_press();
        // Keep a separate escape timeout if the prediction service never responds.
        this.waiting = group === 'words' && !this.settings && !k.engine_snapshot.word_response_complete;
        this.deadline = this.waiting ? now + 30 : this.selectionDeadline(group, now);
        k.last_press_time = now;
    }

    // Draw on the hand layer so the shortcut disappears with the letter hands.
    drawShortcut() {
        const k = this.keyboard;
        if (!this.offerWords() || this.settings) return;
        const cell = k.clockgrid.cell_bounds[k.clockgrid.key_chars.length];
        const width = cell.x_end - cell.x_start;
        const radius = Math.min(width / 8, (cell.y_end - cell.y_start) / 3.2);
        const surface = k.clockhand_canvas;
        this.shortcut ??= new Clock(surface, surface, 0, 0, radius, 'Words', true);
        this.shortcut.set_position(cell.x_start + 1.65 * radius, (cell.y_start + cell.y_end) / 2, radius);
        this.shortcut.text_max_width = width - 3.2 * radius;
        const letters = k.engine_snapshot.letters;
        this.shortcut.angle = 2 * Math.PI * (letters.shortcut.phase / letters.num_divs_time - 0.75);
        this.shortcut.draw_face();
        this.shortcut.draw_hand(false);
    }

    atShortcut(now) {
        const {shortcut, num_divs_time, period, latest_time} = this.keyboard.engine_snapshot.letters;
        const offset = (shortcut.phase / num_divs_time - 0.5) * period + now - latest_time;
        return this.offerWords() && Math.abs(offset) <= shortcut.tolerance;
    }

    frame(now) {
        const k = this.keyboard;
        const settings = !!k.settings?.open;
        if (settings !== this.settings || (this.group && now >= this.deadline)) {
            this.settings = settings;
            this.reset();
        }
        const available = settings || this.offerWords();
        if (this.group === 'words' && !available) this.reset();
        if (this.waiting && k.engine_snapshot.word_response_complete) {
            this.waiting = false;
            this.deadline = this.selectionDeadline('words', now);
        }
        const waiting = this.waiting;
        const active = this.group || (!available ? 'letters' : null);
        const turn = this.turn(now);
        this.nearest = Math.cos(turn * Math.PI * 2) >= 0 ? 'letters' : 'words';
        this.choices.forEach((card, i) => {
            const group = card.dataset.group;
            card.classList.toggle('chosen', group === (active || this.nearest));
            card.classList.toggle('muted', !!active && group !== active);
            this.hands[i].style.visibility = active ? 'hidden' : 'visible';
            this.hands[i].style.transform = 'rotate(' + (active ? 0 : turn * 360 + i * 180) + 'deg)';
        });
        const state = [settings, active, available, k.engine_snapshot.word_response_complete].join('/');
        if (state !== this.state) {
            this.state = state;
            const labels = settings ? ['Settings', 'Done'] : ['Alphabet', 'Words'];
            this.choices.forEach((card, i) => card.querySelector('span').textContent = labels[i]);
            this.title.textContent = waiting ? 'Updating words...' : !active ? 'Choose a group' : settings ?
                (active === 'letters' ? 'Choose a setting' : 'Press Space to finish') :
                (active === 'letters' ? (available ? 'Spell or choose Words' : 'Choose a letter') : 'Choose a word or Undo');
        }
        let hint = available ? 'Press Space when its hand reaches 12.' : 'Press Space at noon. No words yet.';
        if (waiting) hint = 'Wait for the word clocks to start.';
        else if (this.group) hint = 'Space at noon. Wait ' + Math.ceil(this.deadline - now) + ' s to go back.';
        if (hint !== this.hint.textContent) this.hint.textContent = hint;
        return waiting ? 'waiting' : active;
    }

    press() {
        const k = this.keyboard;
        if (!k.full_init || !document.hasFocus() || k.in_info_screen || k.in_finished_screen) return;
        const now = k.now();
        const active = this.frame(now);
        if (active === 'waiting') return;
        const shortcut = active === 'letters' && !this.settings && this.atShortcut(now);
        const target = shortcut ? 'words' : active || this.nearest;
        if (!active || shortcut) {
            this.activate(target, now);
            k.play_audio(target === 'words');
        } else if (this.settings) {
            this.reset();
            if (active === 'words') k.settings.on_enter();
            else k.settings.on_press();
        } else if (active === 'words') {
            this.reset();
            k.on_enter();
        } else {
            this.activate('letters', now);
            k.on_press();
        }
        k.press_sign?.show(target === 'words');
        this.frame(now);
    }
}
