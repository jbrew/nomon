// Module imports have independent cache keys, even when the entry URL is versioned.
import {Keyboard} from './keyboard.js?v=trial1';
import {setFont} from './widgets.js';
import {layout, letterModel, theme, theme_ready} from './theme.js';
import {ideal_wait_s} from './engine/config.mjs';
import {loadSpinUnigrams} from './engine/spin.mjs';

const font = new URLSearchParams(document.location.search).get('font') || 'regular';
setFont(font);
// Canvas text doesn't wait for web fonts. Without this, Chrome draws the letters once in a
// fallback font and again on top in OpenDyslexic when the clocks are redrawn.
if (font === 'dyslexic') await document.fonts.load("20px 'OpenDyslexic'");
// The same applies to a theme's own font (?theme=bloom).
else if (theme.name !== 'classic') await theme_ready;
const params = new URLSearchParams(location.search);
const unigrams = layout === 'spin' ? await loadSpinUnigrams(letterModel) : undefined;
const experiment = params.get('experiment') === '1' ? await import('./experiment.mjs') : null;
const trial = experiment?.setupExperiment(params);
export const keyboard = (!experiment || trial) ? new Keyboard(null, false, null, {trial, unigrams}) : null;
if (trial) experiment.exposeExperiment(trial, keyboard);
export const animationTimer = keyboard && setInterval(() => keyboard.animate(), ideal_wait_s * 1000);
