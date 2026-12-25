import {CLOCK_IDS} from './engine/session.mjs';
import {TopClockGrid, predictionLabel} from './top-clock-grid.js';
import {Clock, draw_card, caption, switchHeading} from './widgets.js';
import {theme} from './theme.js';

// These words share the More card. Only its clock is selectable.
function morePreview(ctx, words, x, y, w, h, colour) {
    const line = Math.min(h * .215, w * .14);
    const middle = y + h / 2;
    ctx.save();
    ctx.fillStyle = theme.plot_axis;
    ctx.fillRect(x + w * .48, y + h * .12, 2, h * .76);
    ctx.restore();
    words.forEach((word, i) => {
        const center = middle + (i - (words.length - 1) / 2) * line;
        caption(ctx, word, x + w * .54, center, line * .82, w * .42, colour);
    });
}

// EOW and Spin share the switch headings and letter grid. Keep each group
// of word choices in fixed columns even when the model returns a short list.
export class SwitchClockGrid extends TopClockGrid {
    update(state) {
        const {clockface_canvas: face, clockhand_canvas: hand, keygrid, focus} = this.keyboard;
        const {screen_width: width, screen_height: height, ctx} = face;
        const view = state.eow?.view ?? 'typing';
        const menu = view === 'menu';
        const midWord = !!state.observations.length;
        face.clear();
        hand.clear();
        this.wordClocks.clear();
        this.clocks = [];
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
        const prefixSlots = state.spin && midWord ? state.spin.completions : 2;
        const slots = state.spin && midWord ? prefixSlots + state.spin.complete : 4;
        const ids = state.spin ? [...Array.from({length: slots}, (_, i) => i), CLOCK_IDS.undo]
            : [0, 1, 2, !menu ? CLOCK_IDS.command : midWord ? CLOCK_IDS.literal : 3];
        const header = keygrid.groupHeaderHeight;
        const words = state.spin ? (midWord ? 'Completions' : 'Next words')
            : !menu ? 'Predictions' : midWord ? 'Complete words' : 'More predictions';
        const letters = menu ? 'Actions' : 'Letters';
        const rowHeight = menu ? height / 2 : keygrid.predictionHeight;
        const pitch = width / ids.length;
        const gap = Math.min(12, rowHeight * 0.045, pitch * 0.04);
        const labelSize = Math.min(27, header * 0.54, pitch * 0.14);
        const previous = state.eow?.repeat_length;
        if (!menu && previous) {
            const n = state.observations.length;
            const hint = n > previous ? 'Using new spelling only' : 'Spell again  ·  ' + n + ' of ' + previous + ' combined';
            const margin = keygrid.predictionWidth ? header * .2 : 2 * gap;
            caption(ctx, hint, width - margin, rowHeight + header / 2, labelSize,
                (width - keygrid.predictionWidth) * .45, theme.text_secondary, 'right');
        }
        if (keygrid.predictionWidth) {
            const loading = state.spin && !state.word_response_complete;
            const groups = [{title: words, ids: loading ? [] : ids}];
            if (!loading && state.spin && midWord) {
                groups[0].ids = ids.slice(0, prefixSlots);
                groups.push({title: 'Complete words', ids: ids.slice(prefixSlots, slots)}, {ids: [CLOCK_IDS.undo]});
            } else if (state.eow && (!menu || midWord)) {
                groups[0].ids = ids.slice(0, 3);
                groups.push({ids: [ids[3]], title: menu ? 'As typed' : 'Menu',
                    preview: state.eow.more_preview.length ? morePreview : null});
            }
            this.drawColumn(state, groups);
            if (menu) this.drawColumn(state, [{title: letters, ids: state.letters.clocks.map(c => c.id)}], true);
            if (loading || (menu && !state.words.clocks[0].active)) {
                const w = menu ? width / 2 : keygrid.predictionWidth;
                const message = loading ? 'Finding words…' : midWord ? 'No other complete words' : 'No more predictions';
                caption(ctx, message, w / 2, height / 2, header * .42, w * .9, theme.text_secondary, 'center');
            }
            return;
        }
        const secondY = rowHeight + header / 2;
        const titleWidth = pitch * (state.spin ? Math.min(prefixSlots, 2) - .1 : 2.8);
        if (focus) {
            caption(ctx, words.toUpperCase(), 2 * gap, header / 2, labelSize, titleWidth);
            caption(ctx, letters.toUpperCase(), 2 * gap, secondY, labelSize, width / 2);
        } else {
            switchHeading(ctx, 'Enter', words, theme.hand.word, 2 * gap, header / 2, titleWidth, header);
            switchHeading(ctx, 'Space', letters, theme.hand.letter, 2 * gap, secondY, titleWidth, header);
        }
        if (state.spin && midWord) {
            caption(ctx, 'Complete words', prefixSlots * pitch + 2 * gap, header / 2,
                Math.min(44, header * .45, titleWidth * .08) * .82, state.spin.complete * pitch - 4 * gap, theme.text);
        } else if (!state.spin && (!menu || midWord)) {
            caption(ctx, menu ? 'AS TYPED' : 'MENU', 3 * pitch + 2 * gap, header / 2, labelSize, pitch * 0.9);
        }
        if (menu && !state.words.clocks[0].active) {
            const center = pitch * (midWord ? 1.5 : 2);
            caption(ctx, midWord ? 'No other complete words' : 'No more predictions',
                center, (rowHeight + header) / 2, labelSize * 1.3, center * 1.8, theme.text_secondary, 'center');
        }

        if (state.spin && !state.word_response_complete) {
            caption(ctx, 'Finding words…', width / 2, (rowHeight + header) / 2,
                labelSize * 1.3, width * .9, theme.text_secondary, 'center');
            return;
        }

        for (const [col, id] of ids.entries()) {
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
                const label = row ? item.label : predictionLabel(state, item);
                const preview = id === CLOCK_IDS.command && state.eow.more_preview.length > 0;
                const clock = new Clock(face, hand, x + w * (preview ? .24 : .5), y + h / 2 - radius * .47, radius, label, !row);
                clock.card_label = true;
                clock.label_pos = 'below';
                clock.text_scale = menu ? .77 : .94;
                clock.text_max_width = w * (preview ? .42 : .91);
                clock.stale = !row && this.stale;
                if (preview) morePreview(ctx, state.eow.more_preview, x, y, w, h, clock.label_colour);
                this.drawChoice(clock, item);
            }
        }
    }
}
