import {CLOCK_IDS} from './engine/session.mjs';
import {key_chars, n_pred} from './kconfig.js';
import {theme, rankedLayout} from './theme.js';
import {Clock, caption, draw_card, getFontFamily, switchHeading} from './widgets.js';

// The clock label in the engine remains the exact text to commit.
export function predictionLabel(state, item) {
    if (item.id === CLOCK_IDS.undo) return state.undo_hint.label;
    if (item.id === state.restore_id) return 'Restore “' + item.label + '”';
    if (item.id === CLOCK_IDS.literal) return '“' + item.label + '”';
    return item.label;
}

function predictionRows(state, maxRows) {
    const literal = state.literal_word ? [{title: 'As typed', ids: [CLOCK_IDS.literal]}] : [];
    if (rankedLayout) {
        const ids = state.valid_word_indices.filter(id => id < CLOCK_IDS.literal);
        const count = ids.length + literal.length;
        const rows = count > 3 ? maxRows : 1;
        // Balance the cards across rows in rank order, with the literal last.
        return Array.from({length: rows}, (_, row) => {
            const slots = ids.slice(Math.ceil(row * count / rows), Math.ceil((row + 1) * count / rows));
            const groups = slots.length ? [{title: 'Predictions', ids: slots}] : [];
            if (row === rows - 1) groups.push(...literal);
            return groups;
        });
    }
    // Recover the service ranking after grouping completions by next letter.
    const prefix = state.valid_word_indices.filter(id => id < CLOCK_IDS.best);
    // A locally inserted Restore has no model score and goes last.
    const score = id => state.words_by_letter[key_chars[Math.floor(id / n_pred)]][id % n_pred].logprob ?? -Infinity;
    prefix.sort((a, b) => score(b) - score(a));
    const groups = [
        {title: 'Completions', ids: prefix},
        {title: 'Whole words', ids: state.best_words.map((_, i) => CLOCK_IDS.best + i)},
        ...literal
    ].filter(group => group.ids.length);
    return maxRows > 1 && groups.length > 1 ? [groups.slice(0, 1), groups.slice(1)] : [groups];
}

export class TopClockGrid {
    constructor(keyboard) {
        this.keyboard = keyboard;
        this.stale = false;
        this.wordClocks = new Map();
        this.generate_layout();
    }

    get_letter_clock_index(id) {
        return id;
    }

    get_clock_for_word_logical_index(id) {
        return this.wordClocks.get(id);
    }

    generate_layout() {
        const {keygrid, clockface_canvas, clockhand_canvas, output_canvas} = this.keyboard;
        this.clocks = [];
        this.wordClocks.clear();
        for (const [row, letters] of keygrid.target_layout.entries()) {
            const [top, bottom] = keygrid.y_positions[row];
            for (const [col, letter] of letters.entries()) {
                const [left, right] = keygrid.x_positions[row][col];
                const radius = Math.min((right - left) * 0.32, (bottom - top) * (theme.dot ? 0.32 : 0.25));
                const y = (top + bottom) / 2 + radius * (theme.dot ? 0.05 : -0.48);
                const clock = new Clock(clockface_canvas, clockhand_canvas, (left + right) / 2, y, radius, letter);
                clock.label_pos = theme.dot ? 'inside' : 'below';
                clock.draw_face();
                this.clocks.push(clock);
            }
        }
        this.actionCard = output_canvas.actionCard;
    }

    update(state) {
        const {keygrid, clockface_canvas, clockhand_canvas} = this.keyboard;
        const width = keygrid.predictionWidth || clockface_canvas.screen_width;
        const height = keygrid.predictionWidth ? clockface_canvas.screen_height : keygrid.predictionHeight;
        for (const layer of [clockface_canvas, clockhand_canvas]) {
            layer.ctx.clearRect(0, 0, width, height);
        }
        this.wordClocks.clear();
        if (keygrid.predictionWidth) {
            this.drawColumn(state, predictionRows(state, 1)[0]);
            this.drawActions(state);
            return;
        }
        const rows = predictionRows(state, keygrid.predictionRows);
        const rowHeight = height / rows.length;
        const header = keygrid.groupHeaderHeight;
        if (!rows[0].length && header) {
            switchHeading(clockface_canvas.ctx, 'Enter', 'Words', theme.hand.word, Math.min(24, width * .015),
                header / 2, width * .8, header);
        }
        for (const [index, row] of rows.entries()) {
            if (!row.length) continue;
            const slots = row.reduce((sum, group) => sum + group.ids.length, 0);
            const pitch = width / slots;
            let start = 0;
            for (const group of row) {
                this.drawGroup(state, group, start, index * rowHeight, pitch, rowHeight);
                start += group.ids.length * pitch;
            }
        }
        this.drawActions(state);
    }

    // Lay out the same logical clocks vertically. The EOW menu pairs two
    // equal columns, one for words and one for the Space actions.
    drawColumn(state, groups, actions = false) {
        const {keygrid, clockface_canvas: face, clockhand_canvas: hand, focus} = this.keyboard;
        const {ctx, screen_height: height} = face;
        const width = state.eow?.view === 'menu' ? face.screen_width / 2 : keygrid.predictionWidth;
        const left = actions ? width : 0;
        const header = keygrid.groupHeaderHeight;
        const gap = keygrid.y_positions[0][0] - header;
        const title = groups[0]?.title ?? 'Words';
        if (focus) caption(ctx, title.toUpperCase(), left + gap, header / 2, header * .4, width - 2 * gap);
        else switchHeading(ctx, actions ? 'Space' : 'Enter', title, actions ? theme.hand.letter : theme.hand.word,
            left + gap, header / 2, width - 2 * gap, header);

        const count = groups.reduce((n, group) => n + group.ids.length, 0);
        if (!count) return;
        // Large Likely lists read down the first column, then the second.
        const columns = Math.min(keygrid.predictionColumns, Math.ceil(count / 9));
        const rows = Math.ceil(count / columns);
        const section = Math.min(header * .6, height / rows * .5);
        const labels = columns === 1 ? groups.slice(1).filter(g => g.title).length : 0;
        const pitch = (height - header - gap - labels * section) / rows;
        const h = pitch - gap, w = (width - gap) / columns - gap;
        const radius = Math.min(h * .3, w * .104);
        let offset = header + gap, slot = 0;
        for (const group of groups) {
            if (slot && group.title && columns === 1) {
                const y = offset + slot * pitch + (section - gap) / 2;
                caption(ctx, group.title.toUpperCase(), left + gap, y, section * .56, w);
                offset += section;
            }
            for (const id of group.ids) {
                const x = left + gap + Math.floor(slot / rows) * (w + gap);
                const y = offset + (slot % rows) * pitch;
                slot++;
                const item = (actions ? state.letters : state.words).clocks[id];
                if (!item.active) continue;
                draw_card(ctx, x, y, w, h);
                const label = actions ? item.label : predictionLabel(state, item);
                const r = group.preview ? Math.min(radius, w * .075) : radius;
                const clock = new Clock(face, hand, x + r * 1.8, y + h / 2, r, label, !actions);
                clock.card_label = true;
                clock.text_gap = 1.72;
                // Keep small, dense lists readable without shrinking the clocks.
                clock.text_scale = Math.max(1.08, Math.min(32, h * .48, w * .11) / r);
                clock.text_max_width = w * (group.preview ? .45 : .96) - r * (1.8 + clock.text_gap);
                clock.stale = !actions && this.stale;
                if (group.preview) group.preview(ctx, state.eow.more_preview, x, y, w, h, clock.label_colour);
                this.drawChoice(clock, item);
            }
        }
    }

    drawGroup(state, group, left, top, pitch, height) {
        const {clockface_canvas, clockhand_canvas} = this.keyboard;
        const ctx = clockface_canvas.ctx;
        const gap = Math.min(12, height * 0.045, pitch * 0.04);
        const keyHeader = top === 0 && this.keyboard.keygrid.groupHeaderHeight;
        const header = keyHeader || Math.min(54, height * 0.27);
        const radius = Math.min((height - header - gap) * 0.23, pitch * 0.17);
        const width = pitch * group.ids.length - 4 * gap;
        if (keyHeader && left === 0) {
            switchHeading(ctx, 'Enter', group.title, theme.hand.word, 2 * gap, header / 2, width, header);
        } else {
            ctx.save();
            ctx.font = '600 ' + Math.min(27, header * 0.52, pitch * 0.13) + 'px ' + getFontFamily();
            ctx.fillStyle = theme.text_secondary;
            ctx.textBaseline = 'middle';
            ctx.fillText(group.title.toUpperCase(), left + 2 * gap, top + header / 2, width);
            ctx.restore();
        }
        for (const [i, id] of group.ids.entries()) {
            const x = left + i * pitch + gap;
            const y = top + header;
            const w = pitch - 2 * gap;
            const h = height - header - gap;
            draw_card(ctx, x, y, w, h);
            const item = state.words.clocks[id];
            const label = predictionLabel(state, item);
            const clock = new Clock(clockface_canvas, clockhand_canvas,
                x + w / 2, y + h / 2 - radius * 0.46, radius, label, true);
            clock.label_pos = 'below';
            clock.text_scale = 0.94;
            clock.text_max_width = w * 0.92;
            clock.stale = this.stale;
            this.drawChoice(clock, item);
        }
    }

    drawActions(state) {
        const {clockface_canvas_word: face, clockhand_canvas_word: hand} = this.keyboard;
        face.ctx.clearRect(0, 0, face.screen_width, face.screen_height);
        hand.ctx.clearRect(0, 0, hand.screen_width, hand.screen_height);
        const {x, width, height} = this.actionCard;
        const radius = Math.min(width * 0.086, height * 0.14);
        for (const [i, id] of [CLOCK_IDS.undo, CLOCK_IDS.command].entries()) {
            const item = state.words.clocks[id];
            if (!item?.active) continue;
            const y = height * 0.52 * i;
            draw_card(face.ctx, x, y, width, height * 0.48);
            const clock = new Clock(face, hand, x + radius * 1.75, y + height * 0.24, radius, predictionLabel(state, item), true);
            clock.text_scale = 0.94;
            clock.text_gap = 1.65;
            clock.text_max_width = width - radius * 4;
            clock.stale = this.stale;
            this.drawChoice(clock, item);
        }
    }

    drawChoice(clock, item) {
        clock.angle = item.angle;
        clock.draw_face();
        clock.draw_hand();
        if (clock.is_word_clock) this.wordClocks.set(item.id, clock);
        else this.clocks[item.id] = clock;
    }
}
