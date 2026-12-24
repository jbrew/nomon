// Visual themes, chosen with ?theme= in the page URL. "bloom", the updated design with dot clocks, is
// the default since 4 Dec; ?theme=classic keeps the original look exactly. "bloom" and "bloom-dark"
// are the Bloom · Beside design (Apple-style light and dark colours, a soft clock ring, bigger clocks
// with the letter beside them, and words on chips). Only colours, shapes and positions change, never timing.

import {isLikelyCount} from './engine/session.mjs';
import {defaultLetterModel} from './engine/letter-model.mjs';
import {spinDefaults, spinSearches} from './engine/spin.mjs';

const classic = {
    name: 'classic',
    font: 'Helvetica, sans-serif',
    letter_weight: '', word_weight: '',
    grid_bg: '#eeeeee', grid_bg_pause: '#bfeec2',
    cell: '#ffffff', cell_pause: '#ecfff0', cell_flash: '#bfeec2', cell_line: '#000000', cell_radius: 0,
    // Outline widths in canvas pixels (high contrast only; null keeps the canvas default).
    cell_line_width: null, box_line_width: null,
    face: '#ffffff',
    ring: {winner: '#00ff00', stale: '#bbbbbb', word: '#00aa44', letter: '#0056ff', plain: '#000000'},
    hand: {winner: '#00ff00', stale: '#bbbbbb', word: '#00aa44', letter: '#0056ff', plain: '#000000'},
    // Line widths are the clock radius divided by these numbers.
    ring_div: 5, hand_div: 5,
    // Lines on the small word clocks (in the keys and End of Word) are this many times thicker.
    small_word_line_scale: 1,
    noon: '#ff0000', noon_div: 10, noon_glow: 0, noon_on_face: false,
    // Layout switches for the Bloom themes (all off here, so the classic page is unchanged).
    letter_below: false, finish_card: false, word_clock_ratio: null,
    // Long words shrink to fit, never below this fraction of their size.
    fit_floor: 0.5, cut_long_words: false,
    text: '#000000', text_stale: '#999999', text_secondary: '#000000',
    box_bg: '#eeeeee', box: '#ffffff', box_line: '#000000', box_radius: 0,
    plot_axis: '#cccccc', plot_curve: '#0067ff', plot_curve_faded: '#9bb5e0',
    plot_mu: '#cc0000', plot_mu_faded: '#cc8888', plot_text: '#666666', histogram_bar: '#0067ff',
    chip: null, beside: false,
    // High contrast's dot clocks: a solid track for word clocks, and every dot in the text colour.
    dot_track_word: null, dot_plain: false,
    // How big the moving dot or hand is (Settings' "Dot size"); 1 is the design's own size.
    hand_scale: 1,
};

const bloom = {
    ...classic,
    name: 'bloom',
    font: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Inter', system-ui, sans-serif",
    letter_weight: '600 ', word_weight: '600 ',
    grid_bg: '#F2F2F7', grid_bg_pause: '#E3F5E8',
    cell: '#FFFFFF', cell_pause: '#F2FBF4', cell_flash: '#D8F3DF', cell_line: null, cell_radius: 0.14,
    face: '#FFFFFF',
    ring: {winner: '#34C759', stale: '#E5E5EA', word: 'rgba(0,122,255,0.3)', letter: '#E5E5EA', plain: '#E5E5EA'},
    hand: {winner: '#34C759', stale: '#C7C7CC', word: '#007AFF', letter: '#000000', plain: '#000000'},
    ring_div: 6, hand_div: 5.25,
    // The small word clocks are drawn with double-width lines so they stand out (Betsy, 21 Oct).
    small_word_line_scale: 2,
    // Apple's high-contrast orange: 5.3:1 on white (systemOrange #FF9500 is only 2.2:1, below the 3:1 graphics minimum).
    noon: '#C93400', noon_div: 6.5, noon_glow: 0, noon_on_face: true,
    text: '#000000', text_stale: 'rgba(60,60,67,0.3)', text_secondary: 'rgba(60,60,67,0.6)',
    box_bg: '#F2F2F7', box: '#FFFFFF', box_line: null, box_radius: 0.12,
    plot_axis: 'rgba(60,60,67,0.18)', plot_curve: 'rgba(60,60,67,0.45)', plot_curve_faded: 'rgba(60,60,67,0.22)',
    plot_mu: '#C93400', plot_mu_faded: 'rgba(201,52,0,0.45)', plot_text: 'rgba(60,60,67,0.6)', histogram_bar: '#007AFF',
    chip: '#F2F2F7', beside: true,
    // The 21 Oct design: the letter sits under its clock (Keith's idea), so the words get the width;
    // every word clock is the same size, nearly half a letter clock; Undo and the end-of-word choices
    // share one "Finish the word" card. Long words shrink to 60%, then keep their start and end.
    letter_below: true, finish_card: true, word_clock_ratio: 0.457, fit_floor: 0.6, cut_long_words: true,
    // The dot clock (?clock=dot): a grey track, a dark dot with a short tail, and an orange mark at 12
    // (darkened from Apple's orange so it passes 3:1 on white).
    dot_track: '#E5E5EA', dot_mark: '#DB7300',
    // The "⏎ Enter" tag on the Finish the word card.
    badge: 'rgba(118,118,128,0.12)',
};

const bloom_dark = {
    ...bloom,
    name: 'bloom-dark',
    grid_bg: '#000000', grid_bg_pause: '#0B1F12',
    cell: '#1C1C1E', cell_pause: '#13261A', cell_flash: '#1E4D2B',
    face: '#1C1C1E',
    // Word hands use Apple's high-contrast blue: 6.0:1 on the dark keys (systemBlue #0A84FF is 4.7:1).
    ring: {winner: '#30D158', stale: '#3A3A3C', word: 'rgba(64,156,255,0.45)', letter: '#3A3A3C', plain: '#3A3A3C'},
    hand: {winner: '#30D158', stale: '#48484A', word: '#409CFF', letter: '#FFFFFF', plain: '#FFFFFF'},
    // In dark mode the noon line is brighter, thicker and glows a little, so it stays clear next to the white hand.
    noon: '#FF9F0A', noon_div: 5.25, noon_glow: 0.12,
    text: '#FFFFFF', text_stale: 'rgba(235,235,245,0.3)', text_secondary: 'rgba(235,235,245,0.6)',
    box_bg: '#000000', box: '#1C1C1E',
    plot_axis: 'rgba(235,235,245,0.16)', plot_curve: 'rgba(235,235,245,0.45)', plot_curve_faded: 'rgba(235,235,245,0.22)',
    plot_mu: '#FF9F0A', plot_mu_faded: 'rgba(255,159,10,0.45)', plot_text: 'rgba(235,235,245,0.6)', histogram_bar: '#409CFF',
    chip: '#2C2C2E',
    dot_track: '#3A3A3C', dot_mark: '#FF9F0A', badge: 'rgba(118,118,128,0.24)',
};

// The Bloom themes keep today's colour roles (blue letter clocks, green word clocks) so the
// instructions and videos still match (Malik's pick, 19 Oct). Every hand is at least 3.9:1 against
// what it sits on (colourcontrast.cc). ?clocks=mono gives black or white letter hands with blue words.
const bluegreen = {
    // Letters use SureClick's own blue (5.6:1 on white), so the two keyboards match.
    bloom: {ring: {letter: 'rgba(0,86,255,0.28)', plain: 'rgba(0,86,255,0.28)', word: 'rgba(36,138,61,0.32)'},
        hand: {letter: '#0056FF', plain: '#0056FF', word: '#248A3D'}},
    'bloom-dark': {ring: {letter: 'rgba(64,156,255,0.4)', plain: 'rgba(64,156,255,0.4)', word: 'rgba(48,209,88,0.4)'},
        hand: {letter: '#409CFF', plain: '#409CFF', word: '#30D158'}},
};

// High contrast, from Settings (the team's notes, 28 Oct: "options to adjust colors, contrast, dot size"):
// outlined keys and boxes, solid text and rings, a darker dot track, thicker hands and noon lines, and
// every dot in the text colour, with a solid green track for word clocks. Blue letters and green words stay.
const contrast = {
    bloom: {grid_bg: '#FFFFFF', cell_line: '#000000', cell_line_width: 4, box_bg: '#FFFFFF', box_line: '#000000',
        box_line_width: 4, text_stale: '#6E6E73', text_secondary: '#3C3C43', chip: '#FFFFFF',
        ring_div: 5, hand_div: 4.25, noon_div: 5, dot_track: '#8E8E93', dot_track_word: '#248A3D', dot_mark: '#C93400',
        dot_plain: true, winner: '#248A3D', stale: '#8E8E93'},
    'bloom-dark': {grid_bg: '#000000', cell: '#000000', face: '#000000', cell_line: '#FFFFFF', cell_line_width: 4,
        box_bg: '#000000', box: '#000000', box_line: '#FFFFFF', box_line_width: 4, text_stale: '#AEAEB2',
        text_secondary: '#EBEBF5', chip: '#000000', ring_div: 5, hand_div: 4.25, noon_div: 4.5, noon_glow: 0,
        dot_track: '#8E8E93', dot_track_word: '#248A3D', dot_plain: true, winner: '#30D158', stale: '#8E8E93'},
};

// Settings' dot (or hand) sizes; medium is the design's own.
export const hand_sizes = [{name: 'small', scale: 0.8}, {name: 'medium', scale: 1}, {name: 'large', scale: 1.2},
    {name: 'largest', scale: 1.4}];

const themes = {classic, bloom, 'bloom-dark': bloom_dark};
const params = typeof location === 'undefined' ? new URLSearchParams() : new URLSearchParams(location.search);
const requestedLayout = params.get('layout');
export const layout = ['top', 'top5', 'top6', 'likely', 'eow', 'spin'].includes(requestedLayout) ? requestedLayout : 'inline';
const requestedModel = params.get('letterModel');
export const letterModel = ['bigram', 'trigram', 'hybrid'].includes(requestedModel) ? requestedModel : defaultLetterModel;
export const wordSpeedLabel = layout === 'eow' ? 'Word & menu speed' : 'Word speed';
export const topLayout = layout !== 'inline';
// Placement only affects layouts with a separate prediction area.
export const predictionPosition = !topLayout ? 'inline' : params.get('predictionPosition') === 'left' ? 'left' : 'top';
export const switchHeadings = layout === 'eow' || layout === 'spin';
export const holdMode = params.get('switches') === '1' && params.get('mode') === 'hold';
const search = params.get('spinSearch');
export const spinSearch = spinSearches.includes(search) ? search : spinDefaults.search;
const spinCount = (value, fallback) => /^[1-4]$/.test(value) ? Number(value) : fallback;
export const spinCompletions = spinCount(params.get('spinCompletions'), spinDefaults.completions);
export const spinComplete = spinCount(params.get('spinComplete'), spinDefaults.complete);
export const rankedLayout = layout === 'top5' || layout === 'top6' || layout === 'likely' || switchHeadings;
const base = themes[params.get('theme')] || bloom;
const mono = params.get('clocks') === 'mono';
const roles = mono ? null : bluegreen[base.name];
// The Bloom themes draw each clock as a dot travelling a track, with the letter inside; ?clock=hands
// draws hand clocks instead.
const dot = base !== classic && !['hand', 'hands'].includes(params.get('clock'));
// Likely uses one total for every prediction menu. Inline and Top use a per-letter cap.
const wordCount = params.get('words');
export const likelyCount = layout !== 'likely' ? null
    : /^\d+$/.test(wordCount) && isLikelyCount(Number(wordCount)) ? Number(wordCount) : 3;
export const wordsPerLetter = rankedLayout || (topLayout && wordCount === null) ? 3
    : wordCount === '2' || wordCount === '3' ? Number(wordCount) : 1;

/**
 * A Bloom theme's look: its colours with the blue and green roles, and high contrast on top when asked.
 */
function look(name, high) {
    if (name === 'classic') return {...classic, dot_track: bloom.dot_track, dot_mark: bloom.dot_mark};
    const own = themes[name], roles = mono ? null : bluegreen[name];
    const ring = {...own.ring, ...roles?.ring}, hand = {...own.hand, ...roles?.hand};
    if (!high) return {...own, ring, hand};
    const {winner, stale, ...rest} = contrast[name];
    // Solid rings in the hands' own colours.
    return {...own, ...rest, ring: {letter: hand.letter, plain: hand.plain, word: hand.word, winner, stale},
        hand: {...hand, winner, stale: rest.text_stale}};
}

// The Bloom choices made in Settings come back from the page URL: ?contrast=high and ?hand=<size name>.
const high_contrast = params.get('contrast') === 'high';
export const theme = base === classic
    ? {...look('classic', false), beside: wordsPerLetter > 1, letter_below: wordsPerLetter > 1, cut_long_words: topLayout}
    : {...look(base.name, high_contrast), dot, one_word: topLayout || wordsPerLetter === 1, contrast: high_contrast,
    hand_scale: (hand_sizes.find(size => size.name === params.get('hand')) || {scale: 1}).scale};

/**
 * Changes the Bloom colours in place, from Settings: 'bloom' (light) or 'bloom-dark', with or without high
 * contrast. Every module holds this same theme object, so the next redraw shows the change.
 */
export function set_look(name, high) {
    Object.assign(theme, look(name, high), {contrast: high});
    const root = document.documentElement.classList;
    root.remove('theme-bloom', 'theme-bloom-dark');
    root.add('theme-' + name);
    root.toggle('theme-contrast', high);
}

/**
 * Traces a rectangle with rounded corners (radius r) for the current path; a plain rectangle when r is 0.
 */
export function rounded_rect(ctx, x, y, w, h, r) {
    if (r > 0 && ctx.roundRect) ctx.roundRect(x, y, w, h, Math.min(r, w / 2, h / 2));
    else ctx.rect(x, y, w, h);
}

// The app's logo, drawn as the screen's own clock on a white face.
function logo_svg() {
    const face = '<circle r="46" fill="#FFFFFF"/>';
    if (theme.dot) {
        const x = (33 * Math.cos(0.5)).toFixed(2), y = (33 * Math.sin(0.5)).toFixed(2);
        const tx = (33 * Math.cos(-0.46)).toFixed(2), ty = (33 * Math.sin(-0.46)).toFixed(2);
        return `<svg width="24" height="24" viewBox="-50 -50 100 100">${face}<circle r="33" fill="none" stroke="#E5E5EA" stroke-width="9"/>` +
            `<path d="M ${tx} ${ty} A 33 33 0 0 1 ${x} ${y}" fill="none" stroke="#000" stroke-width="9" stroke-linecap="round" opacity=".25"/>` +
            `<circle cx="${x}" cy="${y}" r="9" fill="#000"/><circle cy="-33" r="12.5" fill="#DB7300"/></svg>`;
    }
    return `<svg width="24" height="24" viewBox="-50 -50 100 100">${face}<circle r="36" fill="none" stroke="rgba(0,86,255,.32)" stroke-width="7"/>` +
        '<line x1="0" y1="0" x2="0" y2="-31" stroke="#C93400" stroke-width="7" stroke-linecap="round"/>' +
        '<line x1="-3" y1="2" x2="20" y2="-13" stroke="#0056FF" stroke-width="8" stroke-linecap="round"/></svg>';
}

// Redraws the logo after Settings switches between hand and dot clocks.
export function refresh_logo() {
    const logo = typeof document === 'undefined' ? null : document.querySelector('.theme-logo');
    if (logo) logo.innerHTML = logo_svg();
}

// One row, as in the design: the logo, the app's messages, then Speed with − and +, the
// dyslexia-friendly font and Sound switches, and the buttons. The original controls stay in the page (hidden) and the
// new ones drive them, so keyboard.js works unchanged.
function rebuild_top_bar() {
    const top = document.getElementById('top_bar_top'), bottom = document.getElementById('top_bar_bottom');
    if (!top || !bottom) return;
    const make = (tag, cls, text) => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text) e.textContent = text;
        return e;
    };
    const info = make('div', 'theme-info');
    for (const id of ['session_timer', 'info_label']) {
        const e = document.getElementById(id);
        if (e) info.append(e);
    }
    function speedControl(slider, title) {
        const speed = make('div', 'theme-speed');
        speed.append(make('span', '', title), document.getElementById(slider.id + '_value'));
        const stepper = make('span', 'theme-stepper');
        for (const [step, label] of [[-1, '\u2212'], [1, '+']]) {
            const b = make('button', '', label);
            b.type = 'button';
            b.setAttribute('aria-label', (step < 0 ? 'Decrease ' : 'Increase ') + title.toLowerCase());
            b.addEventListener('click', () => {
                const v = Math.min(+slider.max, Math.max(+slider.min, +slider.value + step));
                if (v !== +slider.value) {
                    slider.value = v;
                    slider.dispatchEvent(new Event('input'));
                }
            });
            stepper.append(b);
        }
        speed.append(stepper);
        return speed;
    }
    const slider = document.getElementById('speed_slider');
    const speed = make('div', 'theme-speeds');
    speed.append(speedControl(slider, 'Letter speed'),
        speedControl(document.getElementById('word_speed_slider'), wordSpeedLabel));
    // The font as a "Dyslexia-friendly font" switch, in the team's words (28 Oct), like the sound switch.
    const font = document.getElementById('font_dropdown');
    const friendly = make('label', 'theme-switch');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = params.get('font') === 'dyslexic';
    box.addEventListener('mousedown', e => e.preventDefault());
    box.addEventListener('change', () => {
        if (!font) return;
        font.value = box.checked ? 'dyslexic' : 'regular';
        font.dispatchEvent(new Event('change'));
    });
    friendly.append(make('span', '', 'Dyslexia-friendly font'), box);
    // Hide the old slider and font rows; keep the sound switch, with its label first.
    if (slider) slider.closest('#top_bar_top > div')?.classList.add('theme-hidden');
    if (font) font.closest('#top_bar_top > div')?.classList.add('theme-hidden');
    const sound = document.getElementById('checkbox_sound');
    if (sound) sound.closest('label')?.classList.add('theme-sound');
    const sound_div = sound ? sound.closest('#top_bar_top > div') : null;
    top.append(info, speed, friendly);
    if (sound_div) top.append(sound_div);
    for (const id of ['send_button', 'session_button', 'help_button']) {
        const e = document.getElementById(id);
        if (e) top.append(e);
    }
    document.getElementById('send_button')?.classList.add('theme-soft');
    bottom.classList.add('theme-hidden');
    // The bar shows the app's messages, but not the standing welcome line (the ? button covers it).
    const label = document.getElementById('info_label');
    if (label) {
        const quiet = () => info.classList.toggle('theme-quiet', /^\s*Welcome/.test(label.textContent));
        quiet();
        new MutationObserver(quiet).observe(label, {childList: true, characterData: true, subtree: true});
    }
}

// Resolves once a non-classic theme's font can be drawn on the canvases (or after 3 s).
export let theme_ready = Promise.resolve();
if (typeof document !== 'undefined' && params.get('switches') === '1') {
    document.documentElement.classList.add('single-switch');
}
if (typeof document !== 'undefined' && topLayout) {
    document.documentElement.classList.add('top-predictions');
    const wordLabel = document.querySelector('label[for="word_speed_slider"] b');
    if (wordLabel) wordLabel.textContent = wordSpeedLabel;
    const locationHint = document.getElementById('prediction-location');
    if (locationHint) locationHint.textContent = predictionPosition === 'left' ? 'to the left of the letters' : 'above the letters';
}
if (typeof document !== 'undefined' && theme.name !== 'classic') {
    document.documentElement.classList.add('theme-' + theme.name);
    document.documentElement.classList.toggle('theme-contrast', theme.contrast);
    // The message and Settings use the dyslexia-friendly font too when it's chosen.
    document.documentElement.classList.toggle('theme-dyslexic', params.get('font') === 'dyslexic');
    // The logo and name at the start of the top bar.
    const brand = document.createElement('div');
    brand.className = 'theme-brand';
    brand.innerHTML = `<span class="theme-logo">${logo_svg()}</span><b>Nomon</b><span>QuickClick</span>`;
    const bar = document.getElementById('top_bar_top');
    if (bar) bar.prepend(brand);
    rebuild_top_bar();
    const font = document.createElement('link');
    font.rel = 'stylesheet';
    font.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap';
    const loaded = new Promise(resolve => { font.onload = font.onerror = resolve; })
        .then(() => document.fonts.load("600 20px 'Inter'")).catch(() => {});
    theme_ready = Promise.race([loaded, new Promise(resolve => setTimeout(resolve, 3000))]);
    document.head.appendChild(font);
}
