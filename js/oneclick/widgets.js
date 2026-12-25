import * as kconfig from './kconfig.js';
import {theme, rounded_rect, topLayout, predictionPosition, likelyCount, switchHeadings, holdMode} from './theme.js';

export function caption(ctx, text, x, y, size, width, colour = theme.text_secondary, align = 'left') {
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
export function switchHeading(ctx, key, title, colour, x, y, width, height) {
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
    const label = holdMode ? (key === 'Enter' ? 'HOLD' : 'TAP') : key.toUpperCase();
    ctx.fillText(label, x + w / 2, y, w * .84);
    ctx.restore();
    const inset = w + size * .65;
    caption(ctx, title, x + inset, y, size * .82, width - inset, theme.text);
}

// Global variable to track font setting
var current_font = 'regular';

/**
 * Get the appropriate font family based on font setting.
 * @returns {string} Font family string
 */
export function getFontFamily() {
    return current_font === 'dyslexic' ? "'OpenDyslexic'" : theme.font;
}

/**
 * The font setting now: 'regular' or 'dyslexic'.
 */
export function getFont() {
    return current_font;
}

/**
 * Set font setting.
 * @param {string} font - Font type ('regular' or 'dyslexic')
 */
export function setFont(font) {
    if (current_font !== font) {
        current_font = font;
        // Trigger font change across the application
        if (window.ClockGrid && window.ClockGrid.update_word_clocks) {
            window.ClockGrid.update_word_clocks();
        }
    }
}

// The size every word clock shares in the Bloom themes (in the keys and in "Finish the word"):
// set by the ClockGrid's layout from its letter clocks, read by the boxes laid out after it.
const shared = {word_radius: null};

/**
 * Shortens a word that is still too wide at its smallest size: its first letters, an ellipsis and
 * as much of the end as fits ("new…sletter"), so two long words never look alike.
 */
function fit_ends(ctx, word, max_width) {
    var head = word.slice(0, 3);
    for (var tail = word.length - head.length - 1; tail > 2; tail--) {
        var text = head + "\u2026" + word.slice(word.length - tail);
        if (ctx.measureText(text).width <= max_width) return text;
    }
    return head + "\u2026" + (word.endsWith('”') ? '”' : '');
}

/**
 * Bounds of the "Finish the word" card (Bloom themes) in output-canvas pixels: level with the text
 * box (which is 0.6 of the window wide, less 15px, and 0.918 of the canvas tall), a 10px gap to its
 * right, and running to the right edge. Undo sits in the top band, the end-of-word choices below it.
 */
function finish_card_bounds(W, H) {
    // Inside the card everything is sized from the word clocks, so it matches the keys at any window size.
    var x = W * 0.612 - 10, right = W - 12, r = shared.word_radius || H * 0.04;
    if (theme.one_word) {
        // One word per key: these clocks are as big as the letter clocks too, as far as the card's height
        // allows, in tighter rows (r is their radius, top the gap over the first row of choices).
        r = Math.min(r, H * 0.918 / 12);
        return {x: x, y: 0, width: right - x, height: H * 0.918, pad: Math.min(W * 0.0175, r * 2.1),
            header: r * 2.6, undo: r * 3, row: r * 2.9, font: r * 1.15, r: r, top: r * 0.3};
    }
    return {x: x, y: 0, width: right - x, height: H * 0.918, pad: Math.min(W * 0.0175, r * 2.1),
        header: r * 4.4, undo: r * 4.9, row: r * 4.6, font: r * 1.9};
}

/**
 * @param {string} canvas_id The id for the canvas element defined in the main HTML page.
 * @param {number} layer_index The zIndex order for display of the canvas element. Higher-valued canvases are displayed on top of lower-valued ones.
 */
export class KeyboardCanvas{
    constructor(canvas_id, layer_index, word) {
        this.canvas = document.getElementById(canvas_id);
        this.canvas.style.zIndex = layer_index;

        this.calculate_size();
    }

    /**
     * Calculates the size of the keyboard based on the available screen space. Styles the canvas position and resolution. Needs to be recalled for each canvas upon any window resizing events.
     * @param {number} bottom_height_factor - The proportion of screen space to allocate for the output canvas on the bottom (the textbox and histogram).
     */
    calculate_size(bottom_height_factor=topLayout ? 0.28 : 0.4){
        this.window_width = window.innerWidth;
        this.window_height = window.innerHeight;

        this.topbar_height = document.getElementById('top_bar_top').getBoundingClientRect().height +
            document.getElementById('top_bar_bottom').getBoundingClientRect().height + 10;

        this.canvas.style.position = "absolute";
        this.canvas.style.top = this.topbar_height.toString().concat("px");
        this.canvas.style.left = "0px";
        this.ctx = this.canvas.getContext("2d");

        this.resolution_factor = 2;
        this.screen_fill_factor = 0.989;
        this.bottom_height_factor = bottom_height_factor;

        this.canvas.width = this.window_width * this.resolution_factor;
        this.canvas.height = (this.window_height - this.topbar_height) * (1 - this.bottom_height_factor) * this.resolution_factor;
        this.canvas.style.width = (this.window_width * this.screen_fill_factor).toString().concat("px");
        this.canvas.style.height = ((this.window_height - this.topbar_height) * (1 - this.bottom_height_factor) * this.screen_fill_factor).toString().concat("px");

        this.screen_width = this.window_width * this.resolution_factor;
        this.screen_height = (this.window_height - this.topbar_height) * (1 - this.bottom_height_factor) * this.resolution_factor;
    }

    /**
     * Clears the content of the canvas, leaving it transparent.
     */
    clear(){
        this.ctx.clearRect(0, 0, this.screen_width, this.screen_height);
    }
}
/**
 * Wrapper class for the canvas elements that display the output elements (textbox and histogram).
 * @param {string} canvas_id - The id for the canvas element defined in the main HTML page.
 * @param {number} y_offset - The number of pixels to shift the canvas down from the top of the window. Equal to the location of the bottom of the bounding-box for the keyboard canvases.
 */
export class OutputCanvas{
    // Settings uses the rightmost card for Done. EOW shows its timing
    // plot there so opening Settings never obscures the wider message.
    get actionCard() {
        return {x: this.screen_width * 0.76, y: 0, width: this.screen_width * 0.235, height: this.screen_height * 0.918};
    }

    constructor(canvas_id, y_offset, layer_index=1) {
        this.canvas = document.getElementById(canvas_id);
        this.canvas.style.zIndex = layer_index;
        this.canvas.style.position = "absolute";
        this.canvas.style.left = "0px";
        this.ctx = this.canvas.getContext("2d");
        this.calculate_size(y_offset);
    }

    /**
     * Calculates the size of the output box based on the available screen space. Styles the canvas position and resolution. Needs to be recalled for each canvas upon any window resizing events.
     * @param {number} y_offset - The number of pixels to shift the canvas down from the top of the window. Equal to the location of the bottom of the bounding-box for the keyboard canvases.
     */
    calculate_size(y_offset){
        this.canvas.style.top = y_offset.toString().concat("px");
        this.window_width = window.innerWidth;
        this.window_height = window.innerHeight;

        this.topbar_height = document.getElementById('top_bar_top').getBoundingClientRect().height +
            document.getElementById('top_bar_bottom').getBoundingClientRect().height;

        this.resolution_factor = 2;
        this.screen_fill_factor = 0.98;
        this.bottom_height_factor = topLayout ? 0.26 : 0.38;

        this.canvas.width = this.window_width * this.resolution_factor;
        this.canvas.height = (this.window_height - this.topbar_height) * (this.bottom_height_factor) * this.resolution_factor;
        this.canvas.style.width = (this.window_width * this.screen_fill_factor).toString().concat("px");
        this.canvas.style.height = ((this.window_height - this.topbar_height) * (this.bottom_height_factor) * this.screen_fill_factor).toString().concat("px");

        this.screen_width = this.window_width * this.resolution_factor;
        this.screen_height = (this.window_height - this.topbar_height) * (this.bottom_height_factor) * this.resolution_factor;
    }
}
/**
 * Specifies the locations of the bounding rectangles of the grid containing the keyboard options. Draws the bounding rectangles on the keygrid_canvas.
 * @param {KeyboardCanvas} keygrid_canvas - The KeyboardCanvas instance used to draw the keygrid
 * @param {Array<Array<String>>} target_layout - A 2D array specifying the relative locations of the keyboard keys.
 */
export class KeyGrid {
    constructor(keygrid_canvas, target_layout) {
        this.keygrid_canvas = keygrid_canvas;
        this.target_layout = target_layout;
        this.ranked_letters = [];

        this.in_pause = false;
        this.generate_layout();
        this.draw_layout();
    }

    /**
     * Calculates the pixel positions for the bounding rectangles in the keygrid. Needs to be recalled on any window resizing event.
     */
    generate_layout() {
        const narrow = this.keygrid_canvas.window_width < 1050;
        this.predictionRows = narrow ? 2 : 1;
        if (switchHeadings) this.predictionRows = 1;
        if (likelyCount !== null) {
            // Size for the literal too, so entering a letter never moves the letter clocks.
            this.predictionRows = Math.min(3, Math.ceil((likelyCount + 1) / (narrow ? 4 : 7)));
        }
        const predictionShare = [0, 0.32, 0.46, 0.55][this.predictionRows];
        const {screen_width: width, screen_height: height} = this.keygrid_canvas;
        this.predictionHeight = predictionPosition === 'top' ? height * predictionShare : 0;
        // Reserve a fixed width for this configuration, including the literal.
        // A short reply or a newly available control must never move the letters.
        this.predictionWidth = 0;
        this.predictionColumns = likelyCount > 8 ? 2 : 1;
        if (predictionPosition === 'left') {
            const single = Math.min(width * .38, Math.max(width * .25, height * .66));
            this.predictionWidth = this.predictionColumns === 1 ? single : Math.min(width * .48, single * 1.6);
        }
        const letterWidth = width - this.predictionWidth;
        // Two-switch layouts reserve a stable band above the letters. EOW
        // and Spin also use this space for single-switch group names.
        const share = switchHeadings ? .14 : this.keygrid_canvas.focus ? 0 :
            topLayout ? Math.min(.1, predictionShare / this.predictionRows / 3) : .11;
        this.groupHeaderHeight = this.predictionWidth ? Math.min(100, height * .11, this.predictionWidth * .16)
            : Math.min(100, height * share);
        const letterTop = this.predictionHeight + this.groupHeaderHeight;
        const letterHeight = this.keygrid_canvas.screen_height - letterTop;
        var y_height = letterHeight / this.target_layout.length * 0.95;
        var y_spacing = letterHeight / (this.target_layout.length + 1) * 0.05;
        var x_width;
        const x_spacing = this.predictionWidth ? Math.min(y_spacing, letterWidth * .009) : y_spacing;

        this.x_positions = [];
        for (var row in this.target_layout) {
            var row_x_positions = [];

            var layout_row = this.target_layout[row];
            x_width = (letterWidth - x_spacing * (layout_row.length + 1)) / layout_row.length;

            for (var col in layout_row) {
                var x_start = this.predictionWidth + col * x_spacing + col * x_width + x_spacing;
                var x_end = x_start + x_width;
                row_x_positions.push([x_start, x_end]);
            }
            this.x_positions.push(row_x_positions);
        }

        this.y_positions = [];
        for (var row in this.target_layout) {
            var y_start = letterTop + row * y_spacing + row * y_height + y_spacing;
            var y_end = y_start + y_height;
            this.y_positions.push([y_start, y_end]);
        }
    }

    // Use the next-letter probabilities before Spin shuffles clock positions.
    // Keep badges on the tile layer so hand and prediction redraws leave them alone.
    set_letter_ranks(scores) {
        this.ranked_letters = scores.map((_, i) => i).sort((a, b) => scores[b] - scores[a])
            .slice(0, 3).map(i => kconfig.key_chars[i]);
        this.draw_layout();
    }

    draw_rank(rank, left, right, top, bottom) {
        const ctx = this.keygrid_canvas.ctx;
        const width = right - left, height = bottom - top;
        // Square tiles leave the least clearance for the moving dot.
        const size = Math.min(54, width * .36, height * .28, Math.max(width, height) * .18);
        const x = right - size * 1.15, y = bottom - size * 1.15;
        ctx.save();
        ctx.beginPath();
        rounded_rect(ctx, x, y, size, size, size * .3);
        ctx.fillStyle = theme.text;
        ctx.fill();
        ctx.fillStyle = theme.cell;
        ctx.font = 'bold ' + size * .8 + 'px ' + getFontFamily();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(rank), x + size / 2, y + size / 2);
        ctx.restore();
    }

    draw_layout() {
        this.keygrid_canvas.ctx.beginPath();
        if (this.in_pause) {
            this.keygrid_canvas.ctx.fillStyle = theme.grid_bg_pause;
        }
        else{
            this.keygrid_canvas.ctx.fillStyle = theme.grid_bg;
        }
        this.keygrid_canvas.ctx.rect(0, 0, this.keygrid_canvas.screen_width, this.keygrid_canvas.screen_height);
        this.keygrid_canvas.ctx.fill();

        if (this.predictionWidth) {
            const {ctx, screen_width: width, focus} = this.keygrid_canvas;
            const header = this.groupHeaderHeight;
            const x = this.x_positions[0][0][0];
            if (focus) caption(ctx, 'LETTERS', x, header / 2, header * .4, width - x);
            else switchHeading(ctx, 'Space', 'Letters', theme.hand.letter, x, header / 2, width - x, header);
        } else if (!switchHeadings && this.groupHeaderHeight) {
            const {ctx, screen_width: width} = this.keygrid_canvas;
            const header = this.groupHeaderHeight;
            const x = Math.min(24, width * .015);
            const y = this.predictionHeight + header / 2;
            switchHeading(ctx, 'Space', 'Letters', theme.hand.letter, x, y, width / 2 - 2 * x, header);
            // Original mixes predictions and letters in the same grid.
            if (!topLayout) {
                switchHeading(ctx, 'Enter', 'Words and actions', theme.hand.word,
                    width / 2 + x, y, width / 2 - 2 * x, header);
            }
        }

        for (var row in this.x_positions) {
            var y_start = this.y_positions[row][0];
            var y_end = this.y_positions[row][1];

            for (var col in this.x_positions[row]) {
                var x_start = this.x_positions[row][col][0];
                var x_end = this.x_positions[row][col][1];

                this.keygrid_canvas.ctx.beginPath();
                if (this.in_pause) {
                    this.keygrid_canvas.ctx.fillStyle = theme.cell_pause;
                }
                else{
                    this.keygrid_canvas.ctx.fillStyle = theme.cell;
                }
                this.draw_cell(x_start, y_start, x_end, y_end);
                const rank = this.ranked_letters.indexOf(this.target_layout[row][col]) + 1;
                if (rank) this.draw_rank(rank, x_start, x_end, y_start, y_end);
            }
        }

    }

    /**
     * Highlights the rectangle of the keygrid specified by the given row and column
     * @param {number} row - the row index in the keygrid of the rectangle to highlight
     * @param {number} col - the column index in the keygrid of the rectangle to highlight
     */
    highlight_square(row, col){
        var y_start = this.y_positions[row][0];
        var y_end = this.y_positions[row][1];

        var x_start = this.x_positions[row][col][0];
        var x_end = this.x_positions[row][col][1];

        this.keygrid_canvas.ctx.beginPath();
        this.keygrid_canvas.ctx.fillStyle = theme.cell_flash;
        this.draw_cell(x_start, y_start, x_end, y_end);
    }

    /**
     * Fills one cell with the current fillStyle: an outlined rectangle in the classic look, a
     * rounded tile without an outline in the Bloom themes.
     */
    draw_cell(x_start, y_start, x_end, y_end) {
        var ctx = this.keygrid_canvas.ctx;
        var width = x_end - x_start, height = y_end - y_start;
        rounded_rect(ctx, x_start, y_start, width, height, theme.cell_radius * Math.min(width, height));
        ctx.fill();
        if (theme.cell_line) {
            if (theme.cell_line_width) ctx.lineWidth = theme.cell_line_width;
            ctx.strokeStyle = theme.cell_line;
            ctx.stroke();
        }
    }
}

/**
 * Specifies the locations of the all clocks (both on and off). Draws the clock faces for all active clocks.
 * @param {Keyboard} parent - The main Keyboard instance.
 * @param {KeyboardCanvas} face_canvas - The KeyboardCanvas instance used to draw the clock faces.
 * @param {KeyboardCanvas} hand_canvas - The KeyboardCanvas instance used to draw the clock hands.
 * @param {KeyGrid} keygrid - The instance of the KeyGrid class.
 * @param {Array<Array<String>>} target_layout - A 2D array specifying the relative locations of the keyboard keys.
 * @param {Array<String>} key_chars - An array of all keys (including characters and corrective options).
 */
export class ClockGrid{
    constructor(parent, face_canvas, hand_canvas, keygrid, target_layout, key_chars){
        this.parent = parent;
        this.face_canvas = face_canvas;
        this.hand_canvas = hand_canvas;
        this.keygrid = keygrid;
        this.target_layout = target_layout;
        this.key_chars = key_chars;
        this.n_pred = kconfig.n_pred;
        this.n_best = kconfig.n_best;

        this.clocks = [];
        this.generate_layout();
        this.draw_all_faces();
        console.log(this.clocks);
    }

    /**
     * Returns physical index in this.clocks of the letter clock for letter_idx (0..n_letters-1).
     */
    get_letter_clock_index(letter_idx) {
        return letter_idx * (this.n_pred + 1) + this.n_pred;
    }

    /**
     * Returns physical index in this.clocks of the word slot (cell_idx, slot). cell_idx
     * is 0..key_chars.length-1; only letter cells host clocks. The EOW cell holds the
     * GaussianPlot instead, so it contributes nothing to this.clocks.
     */
    get_word_clock_index(cell_idx, slot) {
        return cell_idx * (this.n_pred + 1) + slot;
    }

    /**
     * Resolves a word_bc logical index to its Clock instance.
     *   - letter prefix slots live in this.clocks
     *   - BEST decodings and the argmax-actual-typed word live in the End of Word box
     *   - undo lives in the right-column wordgrid.clocks[0]
     */
    get_clock_for_word_logical_index(word_index, wordgrid) {
        var n_letter_inline = this.key_chars.length * this.n_pred;
        var argmax_index = n_letter_inline + this.n_best;
        var eowgrid = this.parent ? this.parent.eowgrid : null;
        if (word_index === argmax_index) {
            // argmax-actual-typed clock: last slot of the End of Word box.
            return eowgrid && eowgrid.clocks ? eowgrid.clocks[this.n_best] : null;
        }
        if (word_index === argmax_index + 1) {
            // UNDO clock: the right-column WordGrid's only slot.
            return wordgrid && wordgrid.clocks ? wordgrid.clocks[0] : null;
        }
        if (word_index === argmax_index + 2) {
            // A command (Settings), at the right of the Undo row.
            return wordgrid ? wordgrid.command_clock || null : null;
        }
        if (word_index >= n_letter_inline) {
            // BEST slot, in the End of Word box above UNDO.
            return eowgrid && eowgrid.clocks ? eowgrid.clocks[word_index - n_letter_inline] : null;
        }
        var letter_idx = Math.floor(word_index / this.n_pred);
        var slot = word_index % this.n_pred;
        return this.clocks[this.get_word_clock_index(letter_idx, slot)];
    }

    /**
     * Draws faces for every non-filler clock in the grid. Used for initial paint and on resize.
     */
    draw_all_faces() {
        for (var i = 0; i < this.clocks.length; i++) {
            var clock = this.clocks[i];
            if (clock != null) {
                clock.draw_face();
            }
        }
    }

    /**
     * Radius of a word slot clock. Capped just under the main letter clock's radius so a
     * cell's word clocks read as subordinate to it, and floored so they stay visible.
     * @param {number} segment_height - vertical space allotted to one slot.
     */
    get_word_clock_radius(segment_height) {
        var R = this.clock_radius;
        return Math.max(R * 0.25,
            Math.min(R * 0.8, (segment_height - R * 0.15) / 2));
    }

    /**
     * Lays out one letter cell's word slot clocks. Clears the cell's word region once so
     * no stale outlines remain, then fills fixed slots: the segment height comes from
     * n_slots, never from how many words happen to be populated, so a clock's position and
     * radius are the same every round. n_slots word clocks fit below the main letter clock
     * and are drawn slightly smaller than it.
     *
     * @param {number} cell_idx - grid cell index, 0..key_chars.length-1. The EOW cell
     *   hosts no clocks — it holds the GaussianPlot.
     * @param {Array} words - LM options ({text, logprob, ...}) to place in this cell.
     * @param {number} n_slots - number of physical word slots this cell has.
     */
    layout_cell_word_clocks(cell_idx, words, n_slots) {
        var R = this.clock_radius;
        var letter_radius = R * 0.9;
        var N = Math.min(words.length, n_slots);
        var cell = this.cell_bounds[cell_idx];
        if (!cell) return;
        if (theme.one_word) return this.layout_cell_one_word(cell, cell_idx, words.slice(0, N), n_slots);
        if (theme.beside) return this.layout_cell_word_chips(cell, cell_idx, words.slice(0, N), n_slots);

        // Word region is everything below the cell's main clock (with small gaps).
        var word_area_top = cell.y_start + 2 * letter_radius + R * 0.2;
        var word_area_bottom = cell.y_end - R * 0.1;
        var word_area_height = word_area_bottom - word_area_top;

        // Per-cell clear of the word region on both face and hand canvases.
        this.face_canvas.ctx.clearRect(
            cell.x_start, word_area_top,
            cell.x_end - cell.x_start, word_area_height
        );
        this.hand_canvas.ctx.clearRect(
            cell.x_start, word_area_top,
            cell.x_end - cell.x_start, word_area_height
        );

        var segment_height = word_area_height / n_slots;
        var word_radius = this.get_word_clock_radius(segment_height);

        for (var slot = 0; slot < n_slots; slot++) {
            var clock = this.clocks[this.get_word_clock_index(cell_idx, slot)];
            if (!clock) continue;
            if (slot < N) {
                var slot_y = word_area_top + (slot + 0.5) * segment_height;
                var slot_x = cell.x_start + R * 1.4; // left-aligned with the main clock
                clock.set_position(slot_x, slot_y, word_radius);
                // Cap the rendered text width so long words shrink to fit the cell.
                clock.text_max_width = cell.x_end - (slot_x + word_radius * 1.25) - R * 0.15;
                clock.filler = false;
                clock.text = words[slot].text;
                clock.draw_face();
            } else {
                clock.filler = true;
                clock.text = "";
            }
        }
    }

    /**
     * Where a key's two clocks go when it shows one word, both the same size (Nick's sketch, 28 Oct): the
     * letter's clock on top and the word's under it, in a column on the left of the key, with the word to
     * the right of its clock. A tall key stacks them down its middle, with the word (and the letter of a
     * hand clock) underneath.
     */
    one_word_spots(x_start, y_start, x_end, y_end) {
        var R = this.clock_radius, mid = (y_start + y_end) / 2;
        // The dot clock's orange dot reaches a little higher above its clock than the moving dot reaches below.
        var above = R * (theme.dot ? 1.3 : 1.2), pitch;
        if (this.one_word_tall) {
            // From the top of the letter clock to the bottom of the word, centred in the key.
            pitch = R * (theme.dot ? 2.65 : 3.5);
            var top = mid - (above + pitch + R * 1.96) / 2, x = (x_start + x_end) / 2;
            return {x: x, letter_y: top + above, word_x: x, word_y: top + above + pitch, word_left: x_start, word_right: x_end};
        }
        // Both clocks centred together by what's drawn.
        pitch = R * (theme.dot ? 2.65 : 2.5);
        var y0 = mid + (above - R * 1.2) / 2;
        return {x: x_start + R * 1.4, letter_y: y0 - pitch / 2, word_x: x_start + R * 1.4, word_y: y0 + pitch / 2,
            word_left: x_start, word_right: x_end - R * 0.25};
    }

    /**
     * One word per key: the key's word, when it has one, on a clock the same size as the letter's.
     */
    layout_cell_one_word(cell, cell_idx, words, n_slots) {
        var R = this.clock_radius, spot = this.one_word_spots(cell.x_start, cell.y_start, cell.x_end, cell.y_end);
        // Clear the word's part of the key, everything under the letter clock.
        var left = cell.x_start, top = spot.word_y - R * 1.3, bottom = cell.y_end;
        this.face_canvas.ctx.clearRect(left, top, cell.x_end - left, bottom - top);
        this.hand_canvas.ctx.clearRect(left, top, cell.x_end - left, bottom - top);
        for (var slot = 0; slot < n_slots; slot++) {
            var clock = this.clocks[this.get_word_clock_index(cell_idx, slot)];
            if (!clock) continue;
            if (slot >= words.length) {
                clock.filler = true;
                clock.text = "";
                continue;
            }
            clock.set_position(spot.word_x, spot.word_y, R);
            // The word to the right of its clock, or under it in a tall key.
            clock.label_pos = this.one_word_tall ? 'below' : 'beside';
            clock.text_scale = theme.dot ? 0.84 : 1;
            clock.text_gap = 1.5;
            clock.text_max_width = this.one_word_tall ? (spot.word_right - spot.word_left) * 0.92
                : spot.word_right - (spot.word_x + R * 1.5);
            clock.filler = false;
            clock.text = words[slot].text;
            clock.draw_face();
        }
    }

    /**
     * Bloom · Beside layout of a cell's words: they stack as rows of chips (word clock and word),
     * in a column beside the letter on wide keys, or under it on narrow ones (Malik's pick, 16 Oct).
     */
    layout_cell_word_chips(cell, cell_idx, words, n_slots) {
        var R = this.clock_radius, width = cell.x_end - cell.x_start, height = cell.y_end - cell.y_start;
        if (this.words_beside && theme.letter_below) {
            // Right of the letter column, with the mockups' margins.
            this.layout_word_rows(cell_idx, words, n_slots, cell.x_start + R * (theme.dot ? 2.67 : 2.78),
                cell.x_end - R * 0.26, cell.y_start + R * 0.3, cell.y_end - R * 0.3);
        } else if (this.words_beside) {
            this.layout_word_rows(cell_idx, words, n_slots,
                cell.x_start + R * 4.25, cell.x_end - R * 0.3, cell.y_start, cell.y_end);
        } else {
            // Below the letter (under its clock, or inside the dot clock), or below a letter beside its clock.
            var words_top = this.under_clock_y(cell.y_start, cell.y_end) + R * (!theme.letter_below ? 1.15 : theme.dot ? 1.35 : 2.35);
            this.layout_word_rows(cell_idx, words, n_slots, cell.x_start + width * 0.07, cell.x_end - width * 0.07,
                words_top, cell.y_end - height * 0.04);
        }
    }

    /**
     * Where the letter clock sits when its words go underneath: 41% down the key, or (the 21 Oct design)
     * near the top, so the words get the rest of a tall key.
     */
    under_clock_y(y_start, y_end) {
        var height = y_end - y_start;
        return theme.letter_below ? y_start + this.clock_radius + height * 0.07 : y_start + height * 0.41;
    }

    /**
     * Stacks a cell's words as rows of chips, centred in the box from left to right and top to
     * bottom. Rows are the same height however many words there are, up to the letter clock's radius.
     */
    layout_word_rows(cell_idx, words, n_slots, left, right, top, bottom) {
        var R = this.clock_radius, even = theme.letter_below && this.words_beside;
        // A little past the rows top and bottom, so no antialiased chip edge is left behind.
        var spill = even ? R * 0.1 : 0;
        this.face_canvas.ctx.clearRect(left - R * 0.2, top - spill, right - left + R * 0.5, bottom - top + 2 * spill);
        this.hand_canvas.ctx.clearRect(left - R * 0.2, top - spill, right - left + R * 0.5, bottom - top + 2 * spill);
        var row_height, gap, radius;
        if (even) {
            // Every word clock the same size however many words there are (shared.word_radius).
            row_height = Math.min(R * 1.22, ((bottom - top) - R * 0.22 * (words.length - 1)) / Math.max(words.length, 1));
            gap = R * 0.22;
            radius = Math.min(row_height * 0.37, shared.word_radius || row_height * 0.37);
        } else if (theme.letter_below) {
            // Under the letter in a tall key: rows fill the space left.
            row_height = Math.min(R * 1.1, (bottom - top) * 0.94 / Math.max(words.length, 1) / 1.1);
            gap = row_height * 0.1;
            radius = row_height * 0.32;
        } else {
            row_height = Math.min(R, (bottom - top) * 0.92 / Math.max(words.length, 1) / 1.17);
            gap = row_height * 0.17;
            radius = row_height * 0.31;
        }
        var y = (top + bottom) / 2 - (words.length * row_height + (words.length - 1) * gap) / 2;
        for (var slot = 0; slot < n_slots; slot++) {
            var clock = this.clocks[this.get_word_clock_index(cell_idx, slot)];
            if (!clock) continue;
            if (slot >= words.length) {
                clock.filler = true;
                clock.text = "";
                continue;
            }
            var clock_x = even ? left + R * 0.17 + radius : left + row_height * 0.54;
            clock.set_position(clock_x, y + row_height / 2, radius);
            clock.chip = true;
            clock.chip_box = {x: left, y: y, width: right - left, height: row_height};
            clock.text_scale = even ? R * (theme.dot ? 0.52 : 0.6) / radius : 1.8;
            clock.text_gap = even ? 1 + R * 0.21 / radius : 1.6;
            clock.text_max_width = even ? right - R * 0.21 - (clock_x + radius * clock.text_gap)
                : right - (clock_x + radius * 1.6) - radius * 0.5;
            clock.filler = false;
            clock.text = words[slot].text;
            clock.draw_face();
            y += row_height + gap;
        }
    }

    /**
     * Updates every cell's word slot clocks after a Language Model update.
     *
     * @param {Object} words_by_letter - map from lowercase letter to array of prefix LM
     *   options; placed in the letter cells. The BEST decodings and the argmax-actual-typed
     *   word are not laid out here — they live in the End of Word box (see EowGrid).
     */
    update_word_clocks(words_by_letter) {
        words_by_letter = words_by_letter || {};
        for (var letter_idx = 0; letter_idx < this.key_chars.length; letter_idx++) {
            var letter = this.key_chars[letter_idx];
            const words = (words_by_letter[letter] || []).map(word =>
                word.type === 'restore' ? {...word, text: '↶ ' + word.text} : word);
            this.layout_cell_word_clocks(letter_idx, words, this.n_pred);
        }
    }

    /**
     * calculates the position and size of all clocks. Needs to be recalled on any window resizing event.
     */
    generate_layout() {

        var x_start;
        var x_end;
        var y_start;
        var y_end;

        // Sized from the row height, but capped by the column width so that in narrow
        // (portrait) windows a letter clock and its letter stay inside their own cell.
        var cell_height = this.keygrid.y_positions[0][1] - this.keygrid.y_positions[0][0];
        var cell_width = this.keygrid.x_positions[0][0][1] - this.keygrid.x_positions[0][0][0];
        // Tall keys (a portrait tablet) put their words under the letter instead.
        var tall = cell_height > cell_width * 0.95;
        // One word per key: the two clocks stacked on the left of a wide key, or down the middle of the key,
        // whichever lets them be bigger.
        var one = !theme.one_word ? null : {tall: Math.min(cell_width * 0.2, cell_height / (theme.dot ? 6.3 : 7.6)),
            wide: Math.min(cell_height / 5.4, cell_width / 6.5)};
        this.one_word_tall = one ? one.tall > one.wide : false;
        this.clock_radius = !theme.beside ? Math.min(cell_height / 8, cell_width / 4.5)
            : one ? Math.max(one.wide, one.tall)
            // The letter under its clock (or inside the dot clock), with the words to the right.
            : theme.letter_below && !tall ? Math.min(cell_height * (theme.dot ? 0.245 : 0.205), cell_width * (theme.dot ? 0.15 : 0.14))
            : theme.letter_below ? Math.min(cell_height * 0.13, cell_width * 0.2)
            // Bloom · Beside: bigger clocks, the letter beside its clock and words on chips below.
            : Math.min(cell_height * 0.24, cell_width * 0.16);
        // Wide keys stack their words in a column beside the letter, so the clocks keep their size
        // (Malik's pick, 16 Oct); keys too narrow for that column put the words underneath.
        var letter_column = this.clock_radius * (!theme.letter_below ? 4.55 : theme.dot ? 2.67 : 2.78);
        this.words_beside = theme.beside && (theme.letter_below
            ? !tall && cell_width - letter_column >= this.clock_radius * 3.2
            : cell_width - letter_column >= this.clock_radius * 2.6);
        shared.word_radius = theme.one_word ? this.clock_radius
            : theme.word_clock_ratio ? this.clock_radius * theme.word_clock_ratio : null;
        this.cell_bounds = [];
        // 28 grid cells: the 27 letters followed by the EOW cell. Letter cells host
        // n_pred prefix word clocks; the EOW cell hosts no clocks at all — its bounds are
        // recorded here only so the GaussianPlot can size itself to that cell.
        this.cells = this.key_chars.concat([kconfig.eow_cell]);

        for (var i = 0; i < this.cells.length; i++){
            var main_char = this.cells[i];
            var main_char_indices = indexOf_2d(this.target_layout, main_char);

            x_start = this.keygrid.x_positions[main_char_indices[0]][main_char_indices[1]][0];
            x_end = this.keygrid.x_positions[main_char_indices[0]][main_char_indices[1]][1];
            y_start = this.keygrid.y_positions[main_char_indices[0]][0];
            y_end = this.keygrid.y_positions[main_char_indices[0]][1];

            this.cell_bounds[i] = {x_start: x_start, y_start: y_start, x_end: x_end, y_end: y_end};

            if (main_char === kconfig.eow_cell){
                // EOW cell: no clocks. The GaussianPlot draws itself into these bounds.
                continue;
            }
            this.generate_word_clock_layout(x_start, y_start, x_end, y_end, this.n_pred);
            this.generate_main_clock_layout(x_start, y_start, x_end, y_end, main_char);

        }
    }

    /**
     * helper function to calculate the relative position of a main character clock
     * @param {number} x_start - the starting x position in pixels of the corresponding KeyGrid bounding box.
     * @param {number} y_start - the starting y position in pixels of the corresponding KeyGrid bounding box.
     * @param {number} x_end - the ending x position in pixels of the corresponding KeyGrid bounding box.
     * @param {number} y_end - the ending y position in pixels of the corresponding KeyGrid bounding box.
     * @param {string} text - the textual component of the clock, i.e. "a"
     */
    generate_main_clock_layout(x_start, y_start, x_end, y_end, text){
        // Letter clock anchored at the TOP of the cell, with its word-clock stack laid
        // out adaptively below. Slight margins keep the circle from touching cell edges.
        var letter_radius = this.clock_radius * 0.9;
        var main_clock_x = x_start + this.clock_radius * 1.4;
        var main_clock_y = y_start + letter_radius + this.clock_radius * 0.1;
        var label_pos = theme.dot ? 'inside' : 'beside';
        if (theme.one_word) {
            var spot = this.one_word_spots(x_start, y_start, x_end, y_end);
            letter_radius = this.clock_radius;
            main_clock_x = spot.x;
            main_clock_y = spot.letter_y;
            if (!theme.dot) label_pos = this.one_word_tall ? 'below' : 'beside';
        } else if (theme.beside) {
            var R = this.clock_radius;
            letter_radius = R;
            if (this.words_beside && theme.letter_below) {
                // The clock on the left with its letter underneath (inside, for the dot clock), centred
                // as a column; the words stack to the right.
                main_clock_x = x_start + R * (theme.dot ? 1.33 : 1.43);
                main_clock_y = theme.dot ? (y_start + y_end) / 2 + R * 0.07 : y_start + ((y_end - y_start) - R * 3.05) / 2 + R;
                if (!theme.dot) label_pos = 'below';
            } else if (this.words_beside) {
                // The clock and its letter on the left, centred vertically; the words stack to their right.
                main_clock_x = x_start + R * 1.55;
                main_clock_y = (y_start + y_end) / 2;
            } else if (theme.letter_below) {
                // Tall keys: the clock near the top, centred, with its letter under it (or inside the dot
                // clock); the words go below.
                main_clock_x = (x_start + x_end) / 2;
                main_clock_y = this.under_clock_y(y_start, y_end);
                if (!theme.dot) label_pos = 'below';
            } else {
                // The clock and its letter (beside it, or inside the dot clock), centred together in the
                // upper part of the cell.
                main_clock_x = (x_start + x_end) / 2 - (theme.dot ? 0 : R * 0.65);
                main_clock_y = this.under_clock_y(y_start, y_end);
            }
        }

        let cur_main_clock = new Clock(this.face_canvas, this.hand_canvas,
                                        main_clock_x, main_clock_y, letter_radius, text);
        cur_main_clock.label_pos = label_pos;
        this.clocks.push(cur_main_clock);
    }
    /**
     * helper function to calculate the relative positions of a cell's word clocks. Generates `count` clock faces.
     * @param {number} x_start - the starting x position in pixels of the corresponding KeyGrid bounding box.
     * @param {number} y_start - the starting y position in pixels of the corresponding KeyGrid bounding box.
     * @param {number} x_end - the ending x position in pixels of the corresponding KeyGrid bounding box.
     * @param {number} y_end - the ending y position in pixels of the corresponding KeyGrid bounding box.
     */
    generate_word_clock_layout(x_start, y_start, x_end, y_end, count){
        // Create `count` placeholder slot clocks for this cell. Real positions and radii
        // are assigned in ClockGrid.update_word_clocks each round so they adapt to how
        // many words actually populate the cell.
        var placeholder_radius = this.clock_radius * 0.5;
        for (var slot = 0; slot < count; slot++) {
            let cur_word_clock = new Clock(this.face_canvas, this.hand_canvas,
                                       x_start, y_start, placeholder_radius, "", true);
            cur_word_clock.filler = true;
            cur_word_clock.line_scale = theme.one_word ? 1 : theme.small_word_line_scale;
            this.clocks.push(cur_word_clock);
        }
    }
}

/**
 * Class to display the textual component of an option next to its corresponding clock.
 * @param {KeyboardCanvas} face_canvas - The KeyboardCanvas instance used to draw the clock faces.
 * @param {number} x_pos - The starting x position in pixels of the label, calculated in the ClockGrid class.
 * @param {number} y_pos - The starting y position in pixels of the label, calculated in the ClockGrid class.
 * @param {number} height - The height in pixels of the label, calculated in the ClockGrid class.
 * @param {string} text - the textual component of the label, i.e. "a", "Undo"
 */
export class Label {

    constructor(face_canvas, x_pos, y_pos, height, text = "") {
        this.face_canvas = face_canvas;
        this.x_pos = x_pos;
        this.y_pos = y_pos;
        this.height = height;
        this.text = text;
    }

    /**
     * Re-draws the text for the label.
     */
    draw_text() {
        this.face_canvas.ctx.clearRect(this.x_pos, this.y_pos+this.height, this.height*10, -this.height*2);
        this.face_canvas.ctx.fillStyle = theme.text;
        var font_height = this.height;
        this.face_canvas.ctx.font = font_height.toString().concat("px " + getFontFamily());
        this.face_canvas.ctx.fillText(this.text, this.x_pos, this.y_pos + font_height / 3);
    }
}

/**
 * Class to manage the drawing and animation of a clock's face and hands.
 * @param {KeyboardCanvas} face_canvas - The KeyboardCanvas instance used to draw the clock faces.
 * @param {KeyboardCanvas} hand_canvas - The KeyboardCanvas instance used to draw the clock hands.
 * @param {number} x_pos - The starting x position in pixels of the clock, calculated in the ClockGrid class.
 * @param {number} y_pos - The starting x position in pixels of the clock, calculated in the ClockGrid class.
 * @param {number} radius - The radius of the clock in pixels, calculated in the ClockGrid class.
 * @param {string} text - The textual component of the clock's option.
 */
export class Clock{
    // Focus is independent of stale prediction replies. Settings clocks use
    // their own surfaces and are all selectable at the same time.
    get inactive() {
        if (this.stale) return true;
        const focus = this.face_canvas.focus;
        return !!focus && (focus.loadingWords || this.is_word_clock !== (focus.group === 'words'));
    }

    // Crossfade both groups on the shared canvas. The noon targets bypass
    // the blend so they always identify the group that receives Space.
    focus_colour(colour, grey = theme.name === 'bloom-dark' ? '#929298' : '#85858C') {
        const focus = this.face_canvas.focus;
        if (!focus || colour === grey) return colour;
        const dim = this.inactive ? 1 - focus.fade : focus.fade;
        if (dim === 0) return colour;
        if (dim === 1) return grey;
        return `color-mix(in srgb, ${colour}, ${grey} ${dim * 100}%)`;
    }

    get label_colour() {
        return this.focus_colour(this.stale ? theme.text_stale : this.dim ? theme.text_secondary : theme.text);
    }

    constructor(face_canvas, hand_canvas, x_pos, y_pos, radius, text="", is_word_clock=false) {
        this.face_canvas = face_canvas;
        this.hand_canvas = hand_canvas;
        this.x_pos = x_pos;
        this.y_pos = y_pos;
        this.radius = radius;
        this.angle = 0;
        this.text = text;
        this.filler = false;
        this.highlighted=true;
        this.winner = false;
        this.is_word_clock = is_word_clock;
        // Multiplies the ring, hand and noon line widths (the small word clocks set it from the theme).
        this.line_scale = 1;
        // Per-clock cap on rendered text width in pixels (set by ClockGrid for word
        // slots so the text doesn't overflow the cell). null = no cap.
        this.text_max_width = null;
        // Set on word clocks while newer word predictions load, so they are drawn greyed
        // out: their words are from before the last press.
        this.stale = false;
        // Set on the word clocks in letter cells in the Bloom themes, which draw a chip behind the word.
        // chip_box fixes the chip's rectangle; text_scale and text_gap size and place the word.
        this.chip = false;
        this.chip_box = null;
        this.text_scale = null;
        this.text_gap = null;
        // Where a letter clock's letter goes: 'beside' it, 'below' it, or 'inside' the dot clock.
        this.label_pos = 'beside';
        // A word clock's grey note after its word (the end-of-word "as typed" choice), and whether the
        // word itself is greyed.
        this.hint = null;
        this.dim = false;
    }

    /**
     * Moves and/or resizes the clock. Used by ClockGrid.update_word_clocks to lay out
     * word slots adaptively based on how many words populate each letter cell.
     */
    set_position(x_pos, y_pos, radius){
        this.x_pos = x_pos;
        this.y_pos = y_pos;
        this.radius = radius;
    }

    /**
     * Draws the clock face on the face_canvas without updating the minute hand.
     */
    draw_face(){
        if (!this.filler) {
            var ctx = this.face_canvas.ctx;
            // Word-clock font is 1.4 * radius (was 1.0) for readability; letter-clock font
            // stays at 2.0 * radius (1.32 * radius beside the bigger Bloom clocks).
            var weight = this.is_word_clock ? theme.word_weight : theme.letter_weight;
            var letter_scale = this.label_pos === 'below' ? 1.1 : this.label_pos === 'inside' ? (this.text === "'" ? 1.2 : 0.84)
                : theme.beside ? 1.32 : 2.0;
            var font_height = this.is_word_clock || this.card_label ? this.radius * (this.text_scale || 1.4) : this.radius * letter_scale;
            ctx.font = weight + font_height.toString().concat("px " + getFontFamily());

            // Mark a standalone space key, but keep spaces in labels such as Restore “coffee”.
            var rendered_text = this.text === " " ? "_" : this.text;
            // If a word-clock text would overflow its cell, shrink the font to fit
            // (with a 0.5x floor so it stays readable for very long words).
            var hint = this.hint;
            if ((this.is_word_clock || this.card_label) && rendered_text && this.text_max_width) {
                var text_width = ctx.measureText(rendered_text).width;
                // A note after the word ("as typed") shrinks with it, and is left off when the word needs the room.
                if (hint) {
                    ctx.font = (font_height * 0.68).toString() + "px " + getFontFamily();
                    var hint_width = font_height * 0.4 + ctx.measureText(hint).width;
                    ctx.font = weight + font_height.toString().concat("px " + getFontFamily());
                    if ((text_width + hint_width) * theme.fit_floor > this.text_max_width) hint = null;
                    else text_width += hint_width;
                }
                if (text_width > this.text_max_width) {
                    font_height *= Math.max(theme.fit_floor, this.text_max_width / text_width);
                    ctx.font = weight + font_height.toString().concat("px " + getFontFamily());
                    // Still too wide at the smallest size (Bloom themes): keep its start and its end. Up to 1%
                    // over is only rounding at the new size, not a word that needs cutting.
                    if (theme.cut_long_words && ctx.measureText(rendered_text).width > this.text_max_width * 1.01) {
                        rendered_text = fit_ends(ctx, rendered_text, this.text_max_width);
                    }
                }
            }
            if (this.chip && theme.chip && rendered_text) {
                // A word in a letter cell sits on a soft chip, never a highlight colour.
                var box = this.chip_box || {x: this.x_pos - this.radius * 1.6, y: this.y_pos - this.radius * 1.5,
                    width: this.radius * 3.45 + ctx.measureText(rendered_text).width, height: this.radius * 3};
                ctx.beginPath();
                ctx.fillStyle = theme.chip;
                rounded_rect(ctx, box.x, box.y, box.width, box.height, box.height * 0.31);
                ctx.fill();
            }

            if (theme.dot) {
                this.draw_dot_track(ctx);
            } else {
                ctx.beginPath();
                ctx.arc(this.x_pos, this.y_pos, this.radius, 0, 2 * Math.PI);
                ctx.fillStyle = theme.face;
                ctx.fill();
                ctx.strokeStyle = this.focus_colour(this.state_colour(theme.ring), theme.ring.stale);
                ctx.lineWidth = this.line_width(theme.ring_div);
                ctx.stroke();
                if (theme.noon_on_face) this.draw_noon(ctx);
            }

            ctx.fillStyle = this.label_colour;
            if (this.label_pos === 'below' || this.label_pos === 'inside') {
                // The letter centred under its clock, or inside the dot clock's track.
                ctx.save();
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                const belowGap = topLayout && (this.is_word_clock || this.card_label) ? 1.58 : 1.26;
                ctx.fillText(rendered_text, this.x_pos, this.label_pos === 'below'
                    ? this.y_pos + this.radius * belowGap + font_height * 0.36 : this.y_pos + this.radius * 0.03);
                ctx.restore();
            } else {
                var text_x = this.x_pos + this.radius * (this.text_gap || 1.25);
                if (this.card_label && this.text_max_width) {
                    ctx.fillText(rendered_text, text_x, this.y_pos + font_height / 3, this.text_max_width);
                } else ctx.fillText(rendered_text, text_x, this.y_pos + font_height / 3);
                if (hint && rendered_text) {
                    var hint_x = text_x + ctx.measureText(rendered_text).width + font_height * 0.4;
                    ctx.font = (font_height * 0.68).toString() + "px " + getFontFamily();
                    ctx.fillStyle = this.focus_colour(theme.text_secondary);
                    ctx.fillText(hint, hint_x, this.y_pos + font_height / 3);
                }
            }
        }
    }

    /**
     * A line width for this clock: its radius over the theme's divisor, times its line_scale.
     */
    line_width(div) {
        return this.radius / div * this.line_scale;
    }

    /**
     * This clock's colour from a theme palette (ring or hand), by its state.
     */
    state_colour(palette) {
        if (this.winner) return palette.winner;
        if (this.stale) return palette.stale;
        if (this.highlighted) return this.is_word_clock ? palette.word : palette.letter;
        return palette.plain;
    }

    /**
     * The dot clock's face: its track, and the orange dot at 12 that the moving dot travels to.
     * Proportions follow the original mockup, where the radius is 42 units.
     */
    draw_dot_track(ctx) {
        // Small word clocks get a thicker track, dot and mark; with one word per key every clock is letter-sized.
        var u = this.radius / 42, w = this.is_word_clock, thick = w && !theme.one_word;
        ctx.beginPath();
        ctx.arc(this.x_pos, this.y_pos, this.radius, 0, 2 * Math.PI);
        // Use the same switch colours for the headings, tracks and moving dots.
        const track = w && this.highlighted && !this.winner && !this.stale && theme.dot_track_word ? theme.dot_track_word
            : this.state_colour(theme.ring);
        ctx.strokeStyle = this.focus_colour(track, theme.ring.stale);
        ctx.lineWidth = (thick ? 12 : 7) * u;
        ctx.stroke();
        // A little bigger than the moving dot, so its edge still shows as that passes over it, like an
        // eclipse (the team, 28 Oct); a bigger dot in Settings keeps a thinner edge, so it stays clear of
        // the clock above.
        ctx.beginPath();
        ctx.arc(this.x_pos, this.y_pos - this.radius, Math.max(thick ? 16 : 12.5, (thick ? 13 : 8.5) * theme.hand_scale + 3) * u,
            0, 2 * Math.PI);
        ctx.fillStyle = this.inactive ? theme.hand.stale : theme.dot_mark;
        ctx.fill();
    }

    /**
     * The dot clock's moving part: a dot on the track at the hand's angle, with a short faded tail.
     * Only a circle around the clock is cleared, so neighbouring clocks are never touched.
     */
    draw_dot(clear) {
        var ctx = this.hand_canvas.ctx, R = this.radius, u = R / 42, w = this.is_word_clock, x = this.x_pos, y = this.y_pos;
        var thick = w && !theme.one_word, k = theme.hand_scale, dot_r = (thick ? 13 : 8.5) * u * k;
        // The cleared circle reaches past the biggest dot Settings offers.
        var reach = Math.max(R * 1.36, R + dot_r + 2 * u);
        if (clear) {
            ctx.save();
            ctx.beginPath();
            ctx.arc(x, y, reach, 0, 2 * Math.PI);
            ctx.clip();
            ctx.clearRect(x - reach, y - reach, reach * 2, reach * 2);
            ctx.restore();
        }
        var colour = this.focus_colour(this.winner ? theme.hand.winner : this.stale ? theme.hand.stale
            : theme.dot_plain ? theme.text : this.state_colour(theme.hand));
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, R, this.angle - 0.96, this.angle);
        ctx.strokeStyle = colour;
        ctx.globalAlpha = 0.25;
        ctx.lineWidth = (thick ? 12 : 7) * u * k;
        ctx.lineCap = "round";
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.beginPath();
        ctx.arc(x + Math.cos(this.angle) * R, y + Math.sin(this.angle) * R, dot_r, 0, 2 * Math.PI);
        // Keep the dot distinct from the noon target even in greyscale.
        // Stroke first so the full dot radius is preserved.
        ctx.strokeStyle = theme.face;
        ctx.lineWidth = 3 * u;
        ctx.stroke();
        ctx.fillStyle = colour;
        ctx.fill();
        ctx.restore();
    }

    /**
     * Draws the noon line from the centre to 12 o'clock on the face, under the hand (Bloom themes).
     */
    draw_noon(ctx) {
        ctx.save();
        ctx.beginPath();
        ctx.moveTo(this.x_pos, this.y_pos);
        ctx.lineTo(this.x_pos, this.y_pos - this.radius * 0.925);
        ctx.strokeStyle = this.inactive ? theme.hand.stale : theme.noon;
        ctx.lineWidth = this.line_width(theme.noon_div);
        ctx.lineCap = "round";
        if (theme.noon_glow && !this.inactive) {
            ctx.shadowColor = ctx.strokeStyle;
            ctx.shadowBlur = this.radius * theme.noon_glow;
        }
        ctx.stroke();
        ctx.restore();
    }

    /**
     * Draws the clock minute hand on the clock_hand canvas.
     * @param {boolean} clear - Whether to clear the canvas of the previously drawn minute hand.
     */
    draw_hand(clear=true) {
        if (!this.filler) {
            if (this.angle > Math.PI * 2) {
                this.angle = this.angle % Math.PI * 2;
            }
            if (theme.dot) {
                this.draw_dot(clear);
                return;
            }
            if (clear) {
                this.hand_canvas.ctx.clearRect(this.x_pos - this.radius, this.y_pos - this.radius,
                    this.radius * 2, this.radius * 2);
            }
            this.hand_canvas.ctx.beginPath();
            this.hand_canvas.ctx.lineCap = "round";

            var angle_correction = 0;
            this.hand_canvas.ctx.moveTo(this.x_pos + Math.cos(this.angle - angle_correction) * this.radius * 0.7,
                this.y_pos + Math.sin(this.angle - angle_correction) * this.radius * 0.7);
            this.hand_canvas.ctx.lineTo(this.x_pos - Math.cos(this.angle - angle_correction) * this.radius * 0.1,
                this.y_pos - Math.sin(this.angle - angle_correction) * this.radius * 0.1);

            this.hand_canvas.ctx.strokeStyle = this.focus_colour(this.state_colour(theme.hand));
            this.hand_canvas.ctx.lineWidth = this.line_width(theme.hand_div) * theme.hand_scale;
            this.hand_canvas.ctx.stroke();

            // The classic noon line goes over the hand; the Bloom themes draw it on the face instead.
            if (!theme.noon_on_face) {
                this.hand_canvas.ctx.beginPath();
                this.hand_canvas.ctx.moveTo(this.x_pos, this.y_pos);
                this.hand_canvas.ctx.lineTo(this.x_pos, this.y_pos - this.radius * 0.925);
                this.hand_canvas.ctx.strokeStyle = this.inactive ? theme.hand.stale : theme.noon;
                this.hand_canvas.ctx.lineWidth = this.line_width(theme.noon_div);
                this.hand_canvas.ctx.stroke();
            }
        }
    }
}

/**
 * Class to handle the display and update of the histogram of the user's current click-time-distribution estimate.
 * @param {OutputCanvas} output_canvas - The OutputCanvas instance used to draw the histogram and text box.
 */
export class Histogram{

    constructor(output_canvas) {
        this.output_canvas = output_canvas;
        this.text = "";
        this.calculate_size();
        this.num_bins = 80;

        this.generate_normal_values();
        this.update(this.dens_li);
    }

    /**
     * Calculates the size of the histogram from the available screen space. Needs to be recalled on any window resizing event.
     */
    calculate_size(){
        this.box_x_offset = this.output_canvas.screen_width * 3 / 5;
        this.box_width = this.output_canvas.screen_width * 2 / 5;
        this.box_height = this.output_canvas.screen_height;
    }

    /**
     * Redraws the histogram based on a new density list estimate from the KDE class.
     * @param {Array<number>} dens_li - An array of integers representing the relative height of each histogram bar.
     */
    update(dens_li){
        this.dens_li = [];
        for (var i in dens_li){
            this.dens_li.push(dens_li[i]);
        }
        this.renormalize();
        this.draw_box();
        this.draw_histogram();
    }

    /**
     * Draws the white box in the background of the histogram.
     */
    draw_box(){
        this.output_canvas.ctx.beginPath();
        this.output_canvas.ctx.fillStyle = "#eeeeee";
        this.output_canvas.ctx.rect(this.box_x_offset, 0, this.box_width, this.box_height);
        this.output_canvas.ctx.fill();

        this.output_canvas.ctx.beginPath();
        this.output_canvas.ctx.fillStyle = "#ffffff";
        this.output_canvas.ctx.strokeStyle = "#000000";
        this.output_canvas.ctx.rect(this.box_x_offset + this.box_height * 0.02, this.box_height * 0.025,
            this.box_width - this.box_height*0.05, this.box_height * 0.95);
        this.output_canvas.ctx.fill();
        this.output_canvas.ctx.stroke();
    }

    /**
     * Generates the initial normal distribution used for the KDE when the user has no prior click data.
     */
    generate_normal_values(){
        this.dens_li = [];
        for (var i = 0; i <= this.num_bins; i++) {
            this.dens_li.push(normal(i, 40, 20));
        }
    }

    /**
     * Normalizes the dens_li values prior to the drawing process.
     */
    renormalize() {
        var normalizer = Math.max.apply(Math, this.dens_li);
        for (var i in this.dens_li) {
            this.dens_li[i] = this.dens_li[i] / normalizer;
        }
    }

    /**
     * Draws the bars of the histogram from the dens_li attribute.
     */
    draw_histogram(){
        var bin_width = (this.box_width - this.box_height*0.05) / (this.num_bins + 1);
        for (var i = 0; i <= this.num_bins; i++){
            this.output_canvas.ctx.beginPath();
            this.output_canvas.ctx.fillStyle = "#0067ff";
            this.output_canvas.ctx.strokeStyle = "#000000";
            var bin_x_offset = this.box_x_offset + this.box_height * 0.02 + bin_width*i;
            this.output_canvas.ctx.rect(bin_x_offset, this.box_height*0.975,
                bin_width, -this.box_height*0.95*(this.dens_li[i]));
            this.output_canvas.ctx.fill();
            this.output_canvas.ctx.stroke();
        }
    }
}

/**
 * Plots the running Gaussian click-delay model used by OneClick (UserDelayModel in
 * clock_inference_engine.js). Occupies the EOW grid cell (row 4, col 7 of the keyboard
 * grid) and draws onto the clock face canvas, so the keygrid's own cell rectangle shows
 * through as the plot's background — including the green pause highlight.
 * update(mu, sigma2, n_samples) is called from keyboard.on_enter so the user can watch
 * the model adapt to their click delays.
 */
export class GaussianPlot{

    /**
     * @param {KeyboardCanvas} face_canvas - the clock face canvas; the plot draws here so
     *   it layers above the keygrid cell rectangle.
     * @param {ClockGrid} clockgrid - source of the EOW cell's bounds.
     */
    constructor(face_canvas, clockgrid) {
        this.face_canvas = face_canvas;
        this.clockgrid = clockgrid;
        this.mu = 0.05;
        this.sigma2 = 0.0144;
        this.n_samples = 0;
        // Fixed plot x-range in seconds; centered on zero so drift in mu is visible.
        this.x_min = -0.5;
        this.x_max = 0.5;
        this.calculate_size();
        this.draw();
    }

    calculate_size(){
        if (topLayout) {
            const {screen_width: width, screen_height: height} = this.face_canvas;
            const card = switchHeadings ? this.face_canvas.actionCard : null;
            this.box_x_offset = card?.x ?? width * 0.61;
            this.box_y_offset = 0;
            this.box_width = card?.width ?? width * 0.14;
            this.box_height = height * 0.918;
            return;
        }
        // The EOW cell is the grid cell right after the 27 letters. It holds no clocks;
        // this plot is its entire content.
        var cell = this.clockgrid.cell_bounds[this.clockgrid.key_chars.length];
        if (!cell) return;
        this.box_x_offset = cell.x_start;
        this.box_y_offset = cell.y_start;
        this.box_width = cell.x_end - cell.x_start;
        this.box_height = cell.y_end - cell.y_start;
    }

    update(mu, sigma2, n_samples){
        this.mu = mu;
        this.sigma2 = sigma2;
        this.n_samples = n_samples;
        this.draw();
    }

    draw(){
        if (!this.box_width) return;
        var ctx = this.face_canvas.ctx;
        // Transparent clear only: the keygrid canvas underneath supplies the white (or
        // pause-green) cell fill and its border.
        ctx.clearRect(this.box_x_offset, this.box_y_offset, this.box_width, this.box_height);

        if (topLayout) draw_card(ctx, this.box_x_offset, this.box_y_offset, this.box_width, this.box_height);
        var pad_x = this.box_width * 0.08;
        var pad_y = this.box_height * 0.10;
        var inner_x = this.box_x_offset + pad_x;
        var inner_y = this.box_y_offset + pad_y;
        var inner_w = this.box_width - 2 * pad_x;
        var inner_h = this.box_height - 2 * pad_y;

        // Vertical layout: plot above, tick band below. No header label band — the user
        // found it more confusing than helpful.
        var tick_h = inner_h * 0.14;
        var plot_x = inner_x;
        var plot_y = inner_y;
        var plot_w = inner_w;
        var plot_h = inner_h - tick_h;
        var baseline_y = plot_y + plot_h;

        var faded = this.n_samples < 3;

        // Baseline + zero gridline.
        ctx.beginPath();
        ctx.strokeStyle = theme.plot_axis;
        ctx.lineWidth = 1;
        ctx.moveTo(plot_x, baseline_y);
        ctx.lineTo(plot_x + plot_w, baseline_y);
        ctx.stroke();

        var zero_t = (0 - this.x_min) / (this.x_max - this.x_min);
        if (zero_t >= 0 && zero_t <= 1) {
            var zero_x = plot_x + zero_t * plot_w;
            ctx.beginPath();
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = theme.plot_axis;
            ctx.moveTo(zero_x, plot_y);
            ctx.lineTo(zero_x, baseline_y);
            ctx.stroke();
            ctx.setLineDash([]);
        }

        // Bell curve (sample x across plot range; normalize y by peak density).
        var sigma = Math.sqrt(this.sigma2);
        var peak = 1 / (Math.sqrt(2 * Math.PI) * sigma);
        var y_scale = (plot_h * 0.85) / peak;
        var n_pts = 80;

        ctx.beginPath();
        ctx.strokeStyle = faded ? theme.plot_curve_faded : theme.plot_curve;
        ctx.lineWidth = 2;
        for (var i = 0; i <= n_pts; i++) {
            var t = i / n_pts;
            var x_val = this.x_min + t * (this.x_max - this.x_min);
            var diff = x_val - this.mu;
            var dens = Math.exp(-0.5 * diff * diff / this.sigma2) / (Math.sqrt(2 * Math.PI) * sigma);
            var px = plot_x + t * plot_w;
            var py = baseline_y - dens * y_scale;
            if (i === 0) ctx.moveTo(px, py);
            else ctx.lineTo(px, py);
        }
        ctx.stroke();

        // Mu marker.
        var mu_t = (this.mu - this.x_min) / (this.x_max - this.x_min);
        if (mu_t >= 0 && mu_t <= 1) {
            var mu_x = plot_x + mu_t * plot_w;
            ctx.beginPath();
            ctx.strokeStyle = faded ? theme.plot_mu_faded : theme.plot_mu;
            ctx.lineWidth = 1.5;
            ctx.moveTo(mu_x, plot_y + plot_h * 0.10);
            ctx.lineTo(mu_x, baseline_y);
            ctx.stroke();
        }

        // X-axis tick labels.
        ctx.fillStyle = theme.plot_text;
        var tick_font = tick_h * 0.55;
        ctx.font = tick_font.toString() + "px " + getFontFamily();
        var left_label = this.x_min.toFixed(1) + "s";
        var right_label = "+" + this.x_max.toFixed(1) + "s";
        ctx.fillText(left_label, plot_x, baseline_y + tick_font * 1.1);
        var rw = ctx.measureText(right_label).width;
        ctx.fillText(right_label, plot_x + plot_w - rw, baseline_y + tick_font * 1.1);
    }
}

/**
 * Fills a box with the theme's card colour: an outlined rectangle in the classic look, a rounded
 * card without an outline in the Bloom themes.
 */
export function draw_card(ctx, x, y, width, height) {
    ctx.beginPath();
    ctx.fillStyle = theme.box;
    rounded_rect(ctx, x, y, width, height, theme.box_radius * Math.min(width, height));
    ctx.fill();
    if (theme.box_line) {
        if (theme.box_line_width) ctx.lineWidth = theme.box_line_width;
        ctx.strokeStyle = theme.box_line;
        ctx.stroke();
    }
}

/**
 * High contrast: the Finish the word card's outline. Its two parts are drawn at different times, so each
 * draws the outline along its own rows (y0 to y1).
 */
function outline_card(ctx, c, y0, y1) {
    if (!theme.box_line) return;
    var width = theme.box_line_width || 1;
    ctx.save();
    ctx.beginPath();
    ctx.rect(c.x - width, y0, c.width + 2 * width, y1 - y0);
    ctx.clip();
    ctx.beginPath();
    rounded_rect(ctx, c.x, c.y, c.width, c.height, theme.box_radius * Math.min(c.width, c.height));
    ctx.lineWidth = width;
    ctx.strokeStyle = theme.box_line;
    ctx.stroke();
    ctx.restore();
}

/**
 * The "End of Word" box: the whole-word candidates an Enter can commit. Sits in the
 * lower-right of the output canvas, below the UNDO WordGrid, in the slot the
 * GaussianPlot used to hold (the plot now lives in the EOW keyboard grid cell).
 *
 * Slots are fixed and ordered to match the word_bc logical indices that
 * ClockGrid.get_clock_for_word_logical_index resolves here: BEST[0..n_best-1] first,
 * then the argmax-actual-typed decode pinned to the last slot. A slot keeps its
 * position and radius however many candidates are populated.
 *
 * @param {OutputCanvas} face_canvas - canvas for the clock faces (clock_face_word).
 * @param {OutputCanvas} hand_canvas - canvas for the clock hands (clock_hand_word).
 * @param {OutputCanvas} output_canvas - canvas for the box and title.
 * @param {number} n_slots - number of candidate slots (kconfig.n_best + 1).
 */
export class EowGrid{

    constructor(face_canvas, hand_canvas, output_canvas, n_slots) {
        this.face_canvas = face_canvas;
        this.hand_canvas = hand_canvas;
        this.output_canvas = output_canvas;
        this.n_slots = n_slots;
        this.words = [];
        this.clocks = [];
        this.calculate_size();
        this.generate_clocks();
        this.draw_box();
    }

    /**
     * Sizes the box from the available screen space. Needs to be recalled on any window
     * resizing event, followed by generate_clocks so the clocks land in the new slots.
     */
    calculate_size(){
        if (theme.finish_card) {
            // The lower part of the "Finish the word" card: the choices in two columns under Undo.
            var c = this.card = finish_card_bounds(this.output_canvas.screen_width, this.output_canvas.screen_height);
            this.box_x_offset = c.x;
            this.box_width = c.width;
            this.box_y_offset = c.y + c.header + c.undo;
            this.box_height = c.height - c.header - c.undo;
            this.title_height = 0;
            this.slot_height = c.row;
            this.clock_radius = theme.one_word ? c.r : shared.word_radius || c.row * 0.23;
            return;
        }
        this.box_width = this.output_canvas.screen_width * 0.18;
        var top_margin = this.output_canvas.screen_height * 0.42;
        var bottom_margin = this.output_canvas.screen_height * 0.02;
        this.box_height = this.output_canvas.screen_height - top_margin - bottom_margin;
        this.box_x_offset = this.output_canvas.screen_width * 0.78;
        this.box_y_offset = top_margin;

        this.title_height = this.box_height * 0.16;
        this.slot_height = (this.box_height * 0.95 - this.title_height) / this.n_slots;
        // Left-anchored like the WordGrid's clock: everything right of the clock is the
        // word text, and the box is narrow.
        this.clock_radius = Math.min(this.slot_height * 0.32, this.box_width * 0.09);
    }

    /**
     * Centre of slot i, in output-canvas pixels.
     */
    slot_center(i){
        if (theme.finish_card) {
            var c = this.card, column = (c.width - 2 * c.pad) / 2;
            return {x: c.x + c.pad + this.clock_radius + (i % 2) * column,
                    y: this.box_y_offset + (theme.one_word ? c.top : this.clock_radius * 1.4) + (Math.floor(i / 2) + 0.5) * this.slot_height};
        }
        var top = this.box_y_offset + this.box_height * 0.025 + this.title_height;
        return {
            x: this.box_x_offset + this.box_width * 0.06 + this.clock_radius * 1.15,
            y: top + (i + 0.5) * this.slot_height
        };
    }

    generate_clocks(){
        this.clocks = [];
        for (var i = 0; i < this.n_slots; i++){
            var pos = this.slot_center(i);
            var clock = new Clock(this.face_canvas, this.hand_canvas,
                                  pos.x, pos.y, this.clock_radius, "", true);
            clock.line_scale = theme.one_word ? 1 : theme.small_word_line_scale;
            // Enter-selectable clocks render green, matching the inline word clocks.
            clock.highlighted = true;
            clock.winner = false;
            clock.angle = 0;
            clock.filler = true;
            clock.text_max_width = this.box_x_offset + this.box_width
                - this.box_width * 0.06 - (pos.x + this.clock_radius * 1.25);
            if (theme.finish_card) {
                // Words at the Undo label's size; the last choice is the letters exactly as typed.
                var column = (this.card.width - 2 * this.card.pad) / 2;
                clock.text_scale = theme.one_word ? 1.15 : 1.9;
                clock.text_gap = theme.one_word ? 1.6 : 2.1;
                clock.text_max_width = column - this.clock_radius * (1 + clock.text_gap) - this.card.pad * 0.5;
                if (i === this.n_slots - 1) {
                    clock.hint = "as typed";
                    clock.dim = true;
                }
            }
            this.clocks.push(clock);
        }
    }

    /**
     * Draws the box background and its "End of Word" title.
     */
    draw_box(){
        var ctx = this.output_canvas.ctx;
        if (theme.finish_card) {
            // The card's lower part (rounded at the bottom), with a hairline under Undo.
            var c = this.card, top = this.box_y_offset, bottom = c.y + c.height;
            var r = theme.box_radius * Math.min(c.width, c.height);
            ctx.clearRect(c.x - 1, top, c.width + 2, bottom - top + 1);
            ctx.beginPath();
            ctx.fillStyle = theme.box;
            if (ctx.roundRect) ctx.roundRect(c.x, top - 1, c.width, bottom - top + 1, [0, 0, r, r]);
            else ctx.rect(c.x, top - 1, c.width, bottom - top + 1);
            ctx.fill();
            ctx.beginPath();
            ctx.moveTo(c.x + c.pad, top + 0.5);
            ctx.lineTo(c.x + c.width - c.pad, top + 0.5);
            ctx.strokeStyle = theme.plot_axis;
            ctx.lineWidth = Math.max(1, this.output_canvas.screen_height * 0.004);
            ctx.stroke();
            outline_card(ctx, c, top - 1, bottom + (theme.box_line_width || 1));
            return;
        }
        ctx.clearRect(this.box_x_offset, this.box_y_offset, this.box_width, this.box_height);

        ctx.beginPath();
        ctx.fillStyle = theme.box_bg;
        ctx.rect(this.box_x_offset, this.box_y_offset, this.box_width, this.box_height);
        ctx.fill();

        var pad = this.box_height * 0.025;
        draw_card(ctx, this.box_x_offset + pad, this.box_y_offset + pad,
            this.box_width - 2 * pad, this.box_height - 2 * pad);

        // Title, centred in the band above the first slot.
        var title = "End of Word";
        var font_size = Math.min(this.title_height * 0.55, this.box_width * 0.13);
        ctx.fillStyle = theme.text_secondary;
        ctx.font = theme.word_weight + font_size.toString() + "px " + getFontFamily();
        var tw = ctx.measureText(title).width;
        ctx.fillText(title,
            this.box_x_offset + (this.box_width - tw) / 2,
            this.box_y_offset + pad + this.title_height * 0.7);
    }

    /**
     * Repopulates the candidate slots after a Language Model update.
     * @param {Array} best_words - BEST (error-corrected, exact-length) LM options.
     * @param {Object|null} argmax_word - the literal argmax decode, or null before a click.
     */
    update(best_words, argmax_word){
        best_words = best_words || [];
        this.words = [];
        for (var i = 0; i < this.n_slots; i++){
            var is_argmax = (i === this.n_slots - 1);
            var word = is_argmax ? argmax_word : best_words[i];
            this.words.push(word && word.text ? word.text : "");
        }
        // Wipe only this box's band on the shared word canvases — the UNDO WordGrid owns
        // the band above and clears its own.
        this.clear_canvases();
        this.draw_box();
        this.draw_clocks();
    }

    clear_canvases(){
        this.face_canvas.ctx.clearRect(this.box_x_offset, this.box_y_offset,
            this.box_width, this.box_height);
        this.hand_canvas.ctx.clearRect(this.box_x_offset, this.box_y_offset,
            this.box_width, this.box_height);
    }

    draw_clocks(){
        for (var i = 0; i < this.clocks.length; i++){
            var clock = this.clocks[i];
            var text = this.words[i] || "";
            if (text === ""){
                // An empty slot draws nothing, and filler also stops the animator from
                // drawing its hand.
                clock.filler = true;
                clock.text = "";
                continue;
            }
            clock.filler = false;
            clock.text = text;
            clock.draw_face();
            clock.draw_hand();
        }
    }
}

/**
 * Class to handle the display of word selection options with clocks to the left of each option.
 * @param {KeyboardCanvas} face_canvas - The KeyboardCanvas instance used to draw the clock faces.
 * @param {KeyboardCanvas} hand_canvas - The KeyboardCanvas instance used to draw the clock hands.
 * @param {OutputCanvas} output_canvas - The OutputCanvas instance used to draw the word grid.
 */
export class WordGrid{

    constructor(face_canvas, hand_canvas, output_canvas, n_words) {
        this.face_canvas = face_canvas;
        this.hand_canvas = hand_canvas;
        this.output_canvas = output_canvas;
        this.word_options = [];
        this.clocks = [];
        this.undo_label = null;
        this.n_words = n_words;
        this.calculate_size();
        this.draw_box();
    }

    /**
     * Calculates the size of the word grid from the available screen space. Needs to be recalled on any window resizing event.
     */
    calculate_size(){
        if (this.n_words === 1 && theme.finish_card) {
            // Undo heads the "Finish the word" card, with the end-of-word choices under it
            // (the first design's bottom right).
            var c = this.card = finish_card_bounds(this.output_canvas.screen_width, this.output_canvas.screen_height);
            this.box_x_offset = c.x;
            this.box_width = c.width;
            this.box_y_offset = c.y + c.header;
            this.box_height = c.undo;
            this.clock_radius = theme.one_word ? c.r : shared.word_radius || c.undo * 0.25;
        } else if (this.n_words === 1) {
            // Upper-right box for the single undo clock; the End of Word box sits below it.
            // Pulled in from the right edge so the right column appears more centered
            // relative to the textbox on the left.
            this.box_width = this.output_canvas.screen_width * 0.18;
            this.box_height = this.output_canvas.screen_height * 0.32;
            this.box_x_offset = this.output_canvas.screen_width * 0.78;
            this.box_y_offset = this.output_canvas.screen_height * 0.04;
            // Kept small deliberately: the clock is left-anchored and everything right of
            // it ("UNDO" plus the hint) has to fit inside a narrow box.
            this.clock_radius = Math.min(this.box_height * 0.18, this.box_width * 0.11);
        } else if (this.n_words === 2) {
            // Right-column box, stacked: argmax-actual-typed on top, UNDO on bottom.
            // The End of Word box starts at 0.42*screen_height; we end at 0.40 for a gap.
            this.box_width = this.output_canvas.screen_width * 0.18;
            this.box_height = this.output_canvas.screen_height * 0.36;
            this.box_x_offset = this.output_canvas.screen_width * 0.78;
            this.box_y_offset = this.output_canvas.screen_height * 0.04;
            this.clock_radius = Math.min(this.box_height * 0.16, this.box_width * 0.18);
        } else {
            this.box_x_offset = this.output_canvas.screen_width * 3 / 5;
            this.box_width = this.output_canvas.screen_width * 2 / 5;
            this.box_height = this.output_canvas.screen_height;
            this.box_y_offset = 0;
            this.clock_radius = Math.min(this.box_height * 0.06, this.box_width * 0.08);
        }
    }

    /**
     * Updates the word options and redraws the grid with clocks.
     * @param {Array} word_options - Array of word option objects with text, type, and display properties.
     * @param {string|null} undo_label - The action shown on the Undo clock. Null hides it.
     * @param {string|null} command - The command the letters typed so far can open ("Settings"
     *   after "set"), drawn at the right of the Undo row in the Finish the word card. Null hides it.
     */
    update(word_options, undo_label = null, command = null){
        // Wipe stale clock drawings (e.g., from a prior layout pass at a different
        // position) — but only inside this grid's own band. The End of Word box shares
        // these canvases and owns the band below.
        var wipe_y = this.box_y_offset || 0;
        this.face_canvas.ctx.clearRect(0, wipe_y, this.face_canvas.canvas.width, this.box_height);
        this.hand_canvas.ctx.clearRect(0, wipe_y, this.hand_canvas.canvas.width, this.box_height);
        this.word_options = word_options.map(x => x.text) || [];
        this.undo_label = undo_label;
        this.command = this.card ? command : null;
        this.generate_clocks();
        this.draw_box();
        this.draw_clocks_and_options();
    }

    /**
     * Generates clock instances for each word option.
     */
    generate_clocks(){
        this.clocks = [];

        const option_height = (this.box_height * 0.95) / this.n_words;

        for (let i = 0; i < this.n_words; i++) {
            const y_start = (this.box_y_offset || 0) + this.box_height * 0.025 + i * option_height;
            const y_center = y_start + option_height / 2;

            // Anchor the clock near the left wall of the box so the "UNDO" text to its
            // right has more room before the right edge. Measured from the inner white
            // rect drawn by draw_box, so the clock sits inside the box, not on its border.
            const clock_x = this.card ? this.card.x + this.card.pad + this.clock_radius
                : this.box_x_offset + this.box_height * 0.02 + this.clock_radius * 1.3;
            const clock_y = y_center;

            let clock = new Clock(this.face_canvas, this.hand_canvas,
                                clock_x, clock_y, this.clock_radius, "", true);

            // Enter-selectable clocks render green; this matches the inline word clocks
            // (the argmax-actual-typed and UNDO clocks live here in the WordGrid).
            clock.highlighted = true;
            clock.winner = false;
            clock.angle = 0;

            this.clocks.push(clock);
        }
        // The command's clock (Settings), placed when it's drawn; filler (no hand) while there's none.
        this.command_clock = new Clock(this.face_canvas, this.hand_canvas, 0, 0, this.clock_radius, "", true);
        this.command_clock.highlighted = true;
        this.command_clock.filler = true;
    }

    /**
     * Draws the white box in the background of the word grid.
     */
    draw_box(){
        if (this.card) {
            // The card's top part (rounded at the top): "FINISH THE WORD" and the switch that picks from it.
            var c = this.card, ctx = this.output_canvas.ctx, H = this.output_canvas.screen_height;
            var r = theme.box_radius * Math.min(c.width, c.height), bottom = c.y + c.header + c.undo;
            ctx.clearRect(c.x - 1, 0, c.width + 2, bottom);
            ctx.beginPath();
            ctx.fillStyle = theme.box;
            if (ctx.roundRect) ctx.roundRect(c.x, c.y, c.width, bottom - c.y, [r, r, 0, 0]);
            else ctx.rect(c.x, c.y, c.width, bottom - c.y);
            ctx.fill();
            outline_card(ctx, c, c.y - (theme.box_line_width || 1), bottom);
            var size = c.font * 0.6, family = getFontFamily(), mid = c.y + c.header * 0.55;
            // The Enter tip covers every green clock, not just this card's (the team, 28 Oct).
            var title = "FINISH THE WORD", label = holdMode ? "Hold Space to select" : this.face_canvas.focus
                ? "Space selects active clocks" : "\u23CE Use Enter to select green clocks";
            ctx.save();
            ctx.textBaseline = 'middle';
            // Title and tip on one line: a narrow card gets the tip's short form, and both shrink if even
            // that doesn't fit.
            var line_width = function (s) {
                ctx.font = "500 " + s + "px " + family;
                if ('letterSpacing' in ctx) ctx.letterSpacing = (s * 0.04) + 'px';
                var w = ctx.measureText(title).width;
                if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
                ctx.font = "600 " + s + "px " + family;
                return w + s * 1.5 + ctx.measureText(label).width + s * 1.3;
            };
            if (!holdMode && !this.face_canvas.focus && line_width(size) > c.width - 2 * c.pad) label = "\u23CE Enter selects green clocks";
            size *= Math.min(1, (c.width - 2 * c.pad) / line_width(size));
            ctx.font = "500 " + size + "px " + family;
            ctx.fillStyle = theme.text_secondary;
            if ('letterSpacing' in ctx) ctx.letterSpacing = (size * 0.04) + 'px';
            ctx.fillText(title, c.x + c.pad, mid);
            if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
            ctx.font = "600 " + size + "px " + family;
            var tag_w = ctx.measureText(label).width + size * 1.3, tag_h = size * 1.9;
            var tag_x = c.x + c.width - c.pad - tag_w;
            ctx.beginPath();
            rounded_rect(ctx, tag_x, mid - tag_h / 2, tag_w, tag_h, size * 0.5);
            ctx.fillStyle = theme.badge;
            ctx.fill();
            ctx.fillStyle = theme.text_secondary;
            ctx.fillText(label, tag_x + size * 0.65, mid);
            ctx.restore();
            return;
        }
        var oy = this.box_y_offset || 0;
        // Wipe the box region on the output canvas to prevent ghost text from a prior layout.
        this.output_canvas.ctx.clearRect(0, oy, this.output_canvas.canvas.width, this.box_height);

        this.output_canvas.ctx.beginPath();
        this.output_canvas.ctx.fillStyle = theme.box_bg;
        this.output_canvas.ctx.rect(this.box_x_offset, oy, this.box_width, this.box_height);
        this.output_canvas.ctx.fill();

        draw_card(this.output_canvas.ctx, this.box_x_offset + this.box_height * 0.02, oy + this.box_height * 0.025,
            this.box_width - this.box_height*0.05, this.box_height * 0.95);
    }

    /**
     * Draws the clocks and word options in the grid.
     */
    draw_clocks_and_options(){
        if (this.word_options.length < this.n_words - 1) {
            return;
        }

        const ctx = this.output_canvas.ctx;
        const option_height = (this.box_height * 0.95) / this.n_words;
        // For the narrow right-column layouts (1 or 2 slots), cap the font by box
        // width too — option_height alone would overflow the narrow corner box.
        const font_size = this.card ? this.card.font
            : theme.beside
            ? Math.min(option_height * 0.26, this.box_width * 0.085)
            : (this.n_words === 1 || this.n_words === 2)
            ? Math.min(option_height * 0.40, this.box_width * 0.30)
            : option_height * 0.6;

        ctx.font = font_size.toString() + "px " + getFontFamily();
        
        // Clear the clock areas first
        for (let clock of this.clocks) {
            this.face_canvas.ctx.clearRect(clock.x_pos - clock.radius * 1.5, 
                                         clock.y_pos - clock.radius * 1.5,
                                         clock.radius * 3, clock.radius * 3);
            this.hand_canvas.ctx.clearRect(clock.x_pos - clock.radius * 1.5, 
                                         clock.y_pos - clock.radius * 1.5,
                                         clock.radius * 3, clock.radius * 3);
        }
        
        const labels = this.word_options.slice(0, this.n_words - 1).concat(this.undo_label);
        for (const [i, clock] of this.clocks.entries()) {
            const undo = i === this.n_words - 1;
            // Settings keeps its position even when there is nothing to undo.
            if (undo) this.draw_command(ctx, font_size, clock.y_pos);
            clock.filler = !labels[i];
            if (clock.filler) continue;
            const right = this.box_x_offset + this.box_width - this.box_height * .03 - this.clock_radius * .25;
            const reserved = undo ? this.command_width(ctx, font_size) : 0;
            clock.text = labels[i];
            clock.text_gap = 2;
            clock.text_scale = font_size / clock.radius;
            clock.text_max_width = right - reserved - clock.x_pos - clock.radius * clock.text_gap;
            clock.stale = this.stale;
            clock.draw_face();
            clock.draw_hand();
        }
    }

    /**
     * Width the command (a clock, then a gear and its name) takes at the right of the Undo row: none
     * when there's no command.
     */
    command_width(ctx, font_size){
        if (!this.command) return 0;
        ctx.font = theme.word_weight + font_size + "px " + getFontFamily();
        return this.clock_radius * 3.5 + ctx.measureText("\u2699 " + this.command).width;
    }

    /**
     * Draws the command, e.g. Settings once "set" is typed (the team's pick, 28 Oct), right-aligned in the
     * Undo row. It's a green clock like the others, chosen with Enter.
     */
    draw_command(ctx, font_size, y_center){
        var clock = this.command_clock;
        if (!clock) return;
        clock.stale = this.stale;
        clock.filler = !this.command;
        if (!this.command) return;
        var label = "\u2699 " + this.command, family = getFontFamily();
        ctx.font = theme.word_weight + font_size + "px " + family;
        var text_x = this.card.x + this.card.width - this.card.pad - ctx.measureText(label).width;
        clock.set_position(text_x - this.clock_radius * 2, y_center, this.clock_radius);
        clock.draw_face();
        clock.draw_hand();
        ctx.fillStyle = clock.label_colour;
        ctx.fillText(label, text_x, y_center + font_size / 3);
    }

    /**
     * Updates the angle of a specific clock by index.
     * @param {number} index - The index of the clock to update.
     * @param {number} angle - The new angle for the clock hand.
     */
    update_clock_angle(index, angle){
        if (index >= 0 && index < this.clocks.length) {
            this.clocks[index].angle = angle;
            this.clocks[index].draw_hand();
        }
    }

    /**
     * Clears the word grid display.
     */
    clear(){
        this.word_options = [];
        this.clocks = [];
        
        // Clear clock canvases in the word grid area
        this.face_canvas.ctx.clearRect(this.box_x_offset, 0, this.box_width, this.box_height);
        this.hand_canvas.ctx.clearRect(this.box_x_offset, 0, this.box_width, this.box_height);
        
        this.draw_box();
    }
}

/**
 * Class to handle the display of the output text box that shows what the user has typed.
 * @param {OutputCanvas} output_canvas - The OutputCanvas instance used to draw the histogram and text box.
 */
export class Textbox{

    constructor(output_canvas) {
        this.output_canvas = output_canvas;
        this.text = "";
        this.grey_text = "";
        this.num_selected = 0;
        this.cursor_on = false;
        setInterval(this.toggle_cursor.bind(this), 530);

        this.box = document.getElementById("output_textbox");
        this.box.style.position = 'absolute';  // position it
        this.box.style.left = '5px';

        this.calculate_size();
        this.draw_text("");
    }

    /**
     * Animates the flashing cursor in the text box.
     */
    toggle_cursor(){
        this.cursor_on = this.cursor_on == false;
        this.box.innerHTML = this.format_text();
    }

    /**
     * calculates the size of the text box from the available canvas space.
     */
    calculate_size(){
        this.box.style['top'] = this.output_canvas.canvas.style.top;
        const {screen_width, resolution_factor, screen_fill_factor} = this.output_canvas;
        const textWidth = switchHeadings ? this.output_canvas.actionCard.x * screen_fill_factor / resolution_factor - 15
            : screen_width / resolution_factor * 3/5 - 20;
        this.box.style.width = textWidth + 'px';
        this.box.style['height'] = ((this.output_canvas.screen_height/2)*0.9).toString().concat("px");

    }

    /**
     * Draws the text that the user has written in the textbox.
     * @param {string} text - The text that the user has currently written.
     */
    draw_text(text, grey_text = "", num_selected = 0) {
        this.text = text;
        this.grey_text = grey_text;
        this.num_selected = num_selected;
        this.box.innerHTML = this.format_text();
    }

    format_text() {
        // The cursor blinks by visibility only: swapping "|" for a space added a line-break
        // opportunity every other blink, so a pending word at the end of a line jumped
        // between lines twice a second.
        const cursor = '<span style="visibility: ' + (this.cursor_on ? 'visible' : 'hidden') + ';">|</span>';
        // The cursor stays at the end of the committed text; letter presses only extend the
        // grey prediction, so it advances only when a word is committed with Enter.
        const prefix = this.text.trim() + cursor;
        if (this.num_selected == 0) {
            return prefix + '<span style="color: grey; font-style: italic;">' + this.grey_text + '</span>';
        } else {
            return prefix + '<span style="color: grey; font-style: italic; text-decoration: underline;">' + this.grey_text.slice(0, this.num_selected) + '</span>' +
                '<span style="color: grey; font-style: italic;">' + this.grey_text.slice(this.num_selected) + '</span>';
        }
    }
}

/**
 * Helper function that finds the row and column index position of an object in a nested 2D array.
 * @private
 * @param {Array<Array>} array - The 2D array in which to search.
 * @param item - The item to find in the array.
 * @returns {(number)[]|boolean} - Returns the row and column index of the item if it exists in the array, otherwise returns False.
 */
export function indexOf_2d(array, item){
    for (var row_index in array){
        var row = array[row_index]
        if (row.includes(item)){
            var col_index = array[row_index].indexOf(item);
            return [parseInt(row_index), col_index];
        }
    }
    return false;
}

/**
 * Helper function to generate the probability of a normal function with specified mean and variance at a given input value.
 * @private
 * @param {number} x - The point at which to calculate the probability.
 * @param {number} mu - The mean of the distribution
 * @param {number} sigma_sq - The variance of the distribution
 * @returns {number} - Returns the value of the normal distribution at point x.
 */
export function normal(x, mu, sigma_sq){
    return 1 / Math.sqrt(2 * Math.PI * sigma_sq) * Math.E ** ( (-1 / 2)* ((x - mu)) ** 2 / sigma_sq);
}



