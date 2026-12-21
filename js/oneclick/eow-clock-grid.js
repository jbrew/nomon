import {CLOCK_IDS} from './engine/index.mjs';
import {TopClockGrid} from './top-clock-grid.js';
import {Clock, draw_card, getFontFamily} from './widgets.js';
import {rounded_rect, theme} from './theme.js';

function caption(ctx, text, x, y, size, width, colour = theme.text_secondary, align = 'left') {
    ctx.save();
    ctx.font = '600 ' + size + 'px ' + getFontFamily();
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x, y, width);
    ctx.restore();
}

// Match each switch to its clock colour. Keep the key name readable even
// when only the far-right literal is offered or the first action is disabled.
function switchHeading(ctx, key, title, colour, x, y, width, height) {
    const size = Math.min(44, height * .45, width * .08);
    const w = size * 4.9, h = size * 1.67;
    const dark = theme.name === 'bloom-dark';
    ctx.save();
    ctx.beginPath();
    rounded_rect(ctx, x, y - h / 2, w, h, h * .23);
    ctx.fillStyle = colour;
    ctx.fill();
    if (!dark) {
        ctx.fillStyle = 'rgba(0,0,0,.18)';
        ctx.fill();
    }
    ctx.fillStyle = dark ? '#000' : '#fff';
    ctx.font = 'bold ' + size + 'px ' + getFontFamily();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(key.toUpperCase(), x + w / 2, y, w * .84);
    ctx.restore();
    const inset = w + size * .65;
    caption(ctx, title, x + inset, y, size * .82, width - inset, theme.text);
}

// The fourth column stays in place even when the model returns a short list.
// Menu actions use the letter speed, keyboard colour and Space switch.
export class EowClockGrid extends TopClockGrid {
    update(state) {
        const {clockface_canvas: face, clockhand_canvas: hand, keygrid, focus} = this.keyboard;
        const {screen_width: width, screen_height: height, ctx} = face;
        const {view} = state.eow;
        const menu = view === 'menu';
        const midWord = !!state.observations.length;
        face.clear();
        hand.clear();
        this.wordClocks.clear();
        this.clocks = [];
        this.drawGuide(state);
        if (view === 'typing') {
            this.generate_layout();
            for (const [index, clock] of this.clocks.entries()) {
                clock.angle = state.letters.clocks[index].angle;
                clock.draw_hand();
            }
        } else {
            ctx.fillStyle = theme.grid_bg;
            ctx.fillRect(0, 0, width, height);
            if (view === 'waiting') {
                caption(ctx, 'Finding complete words…', width / 2, height / 2,
                    Math.min(50, height * 0.08), width * 0.9, theme.text, 'center');
                return;
            }
        }
        const rowHeight = menu ? height / 2 : keygrid.predictionHeight;
        const pitch = width / 4;
        const gap = Math.min(12, rowHeight * 0.045, pitch * 0.04);
        const header = menu && !focus ? Math.min(100, rowHeight * .28) : Math.min(60, rowHeight * .24);
        const labelSize = Math.min(27, header * 0.54, pitch * 0.14);
        const words = !menu ? 'Predictions' : midWord ? 'Complete words' : 'More predictions';
        if (focus) {
            caption(ctx, words.toUpperCase(), 2 * gap, header / 2, labelSize, pitch * 2.8);
            if (menu) caption(ctx, 'ACTIONS', 2 * gap, rowHeight + header / 2, labelSize, width / 2);
        } else {
            switchHeading(ctx, 'Enter', words, theme.hand.word, 2 * gap, header / 2, pitch * 2.8, header);
            if (menu) switchHeading(ctx, 'Space', 'Actions', theme.hand.letter, 2 * gap, rowHeight + header / 2, pitch * 2.8, header);
        }
        if (!menu || midWord) {
            caption(ctx, menu ? 'AS TYPED' : 'MENU', 3 * pitch + 2 * gap, header / 2, labelSize, pitch * 0.9);
        }
        if (menu && !state.words.clocks[0].active) {
            const center = pitch * (midWord ? 1.5 : 2);
            caption(ctx, midWord ? 'No other complete words' : 'No more predictions',
                center, (rowHeight + header) / 2, labelSize * 1.3, center * 1.8, theme.text_secondary, 'center');
        }

        for (let col = 0; col < 4; col++) {
            const id = col !== 3 ? col : !menu ? CLOCK_IDS.command : midWord ? CLOCK_IDS.literal : col;
            const x = col * pitch + gap;
            const w = pitch - 2 * gap, h = rowHeight - header - gap;
            for (let row = 0; row <= Number(menu); row++) {
                const item = row ? state.letters.clocks[col] : state.words.clocks[id];
                const y = row * rowHeight + header;
                if (!item.active) {
                    continue;
                }
                draw_card(ctx, x, y, w, h);
                const radius = Math.min(h * .24, w * .18);
                const label = !row && id === CLOCK_IDS.literal ? '“' + item.label + '”' : item.label;
                const clock = new Clock(face, hand, x + w / 2, y + h / 2 - radius * .47, radius, label, !row);
                clock.card_label = true;
                clock.label_pos = 'below';
                clock.text_scale = menu ? .77 : .94;
                clock.text_max_width = w * .91;
                clock.stale = !row && this.stale;
                if (row) {
                    this.clocks[col] = clock;
                    clock.angle = item.angle;
                    clock.draw_face();
                    clock.draw_hand();
                } else this.drawWord(clock, item);
            }
        }
    }

    drawGuide(state) {
        const {clockface_canvas_word: face, focus} = this.keyboard;
        const {x, width, height} = this.actionCard;
        const ctx = face.ctx;
        ctx.clearRect(0, 0, face.screen_width, face.screen_height);
        draw_card(ctx, x, 0, width, height);
        const size = Math.min(width * .068, height * .12, 36);
        const line = (text, y, colour) => caption(ctx, text, x + width * .08, height * y,
            size, width * .84, colour);
        const n = state.observations.length, target = state.eow.repeat_length;
        if (state.eow.view === 'menu') {
            line('Undo', .34, theme.text);
            line(state.undo_hint?.text ?? 'Nothing to undo', .64);
        } else if (target) {
            line('Spell again', .34, theme.text);
            line(n > target ? 'Using new spelling' : n + ' of ' + target + ' letters' +
                (n === target ? '  ·  Combined' : ''), .64);
        } else {
            line(focus ? 'Space selects' : 'Space   ·   Letters', .24, theme.hand.letter);
            line(focus ? 'the orange targets' : 'Enter   ·   Words', .49, theme.hand.word);
            line('Undo and Settings in ' + (n ? 'End of word' : 'More'), .76);
        }
    }
}
