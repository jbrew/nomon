// Run one paired-experiment condition through the website's real keyboard and API.
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {CLOCK_IDS} from '../js/oneclick/engine/index.mjs';
import {use_click_offset} from '../js/oneclick/engine/keyboard-config.mjs';

// Key the Gaussian timing error by target position and attempt, so other models'
// earlier completions and retries don't change the timing of later reference words.
function timingError(seed, wordIndex, attempt, pressIndex, sigmaMs) {
    let n = 2166136261;
    for (const c of JSON.stringify([String(seed), wordIndex, attempt, pressIndex])) {
        n = Math.imul(n ^ c.charCodeAt(0), 16777619);
    }
    function uniform() {
        n = (Math.imul(n, 1664525) + 1013904223) >>> 0;
        return (n + 0.5) / 4294967296;
    }
    return sigmaMs / 1000 * Math.sqrt(-2 * Math.log(uniform())) * Math.cos(2 * Math.PI * uniform());
}

// The driver controls clock frames. API calls and latency measurements keep real time.
async function pressClock(page, group, id, offset) {
    await page.evaluate(({group, id, offset}) => {
        const {keyboard, advance} = window.trialDriver;
        const clocks = keyboard.engine_snapshot[group];
        const step = clocks.period / clocks.num_divs_time;
        const position = ((clocks.period / 2 + offset) % clocks.period + clocks.period) % clocks.period;
        const target = Math.floor(position / step);
        const ticks = (target - clocks.phases[id] + clocks.num_divs_time) % clocks.num_divs_time || clocks.num_divs_time;
        for (let i = 0; i < ticks; i++) {
            advance(step);
            keyboard.animate();
        }
        advance(position - target * step);
    }, {group, id, offset});
    await page.keyboard.press(group === 'letters' ? 'Space' : 'Enter');
    await page.waitForFunction(() => window.trialDriver.keyboard.engine_snapshot.word_response_complete);
}

// Requires a fresh experiment page; each Undo clears the current word's observations.
export async function simulatePhrase(page, {
    retries = 1, noiseSdMs = 0, noiseMs = noiseSdMs, enterNoiseMs = noiseSdMs, seed = '0'
} = {}) {
    if (!Number.isFinite(noiseSdMs) || noiseSdMs < 0) throw new Error('noise-sd-ms must be a nonnegative number');
    if (!Number.isSafeInteger(retries) || retries < 0) throw new Error('retries must be a nonnegative integer');
    if (!Number.isFinite(noiseMs) || noiseMs < 0) throw new Error('noise-ms must be a nonnegative number');
    if (!Number.isFinite(enterNoiseMs) || enterNoiseMs < 0) throw new Error('enter-noise-ms must be a nonnegative number');
    await page.waitForFunction(() => window.quickClickExperiment?.state().ready);
    const reference = await page.evaluate(async () => {
        const {keyboard, animationTimer} = await import(document.getElementById('quickclick-module').src);
        const report = window.quickClickExperiment.report();
        if (report.completed || report.actions.length) throw new Error('Open a fresh trial before simulating');
        clearInterval(animationTimer);
        let time = keyboard.now();
        keyboard.now = () => time;
        window.trialDriver = {keyboard, advance: seconds => { time += seconds; }};
        return report.reference;
    });
    if (await page.locator('#instructions-overlay').isVisible()) await page.keyboard.press('Space');
    const words = [];
    const enterPresses = [];
    let settingsExits = 0;
    for (const [wordIndex, target] of reference.split(' ').entries()) {
        let undos = 0, reopened = 0;
        while (true) {
            const state = await page.evaluate(() => window.quickClickExperiment.state());
            const count = state.observations.length;
            const match = state.words.clocks.find(c => c.active && c.id < CLOCK_IDS.literal && c.label === target);
            if (!match && count < target.length) {
                const letter = state.letters.clocks.find(c => c.label === target[count]);
                const offset = timingError(seed, wordIndex, undos, count, noiseMs);
                await pressClock(page, 'letters', letter.id, state.delay_model.mu + offset);
                continue;
            }

            let id, outcome;
            if (match) {
                id = match.id;
                outcome = 'target-prediction';
            } else if (undos < retries) {
                id = CLOCK_IDS.undo;
                outcome = 'retry';
            } else if (state.best_words.length) {
                id = state.best_words[0].clock_id ?? CLOCK_IDS.best;
                outcome = 'top-whole-word';
            } else {
                id = CLOCK_IDS.literal;
                outcome = 'literal-fallback';
            }
            const delay = state.delay_model;
            const offset = use_click_offset && delay.n_samples >= delay.bootstrap_n ? delay.mu : 0;
            // One Enter ends each attempt. A separate seed key pairs the jitter across
            // conditions even when they need different numbers of letter presses.
            const key = reopened ? `enter-after-settings-${reopened}` : 'enter';
            const jitter = timingError(seed, wordIndex, undos, key, enterNoiseMs);
            await pressClock(page, 'words', id, offset + jitter);
            const selected = await page.evaluate(() => window.trialDriver.keyboard.engine_snapshot.last_selection?.id);
            if (!state.valid_word_indices.includes(selected)) {
                throw new Error('Unexpected non-text clock selection');
            }
            if (!enterNoiseMs && selected !== id) throw new Error('Simulated Enter missed its intended clock');
            enterPresses.push({word_index: wordIndex, attempt: undos, jitter_ms: jitter * 1000,
                intended_id: id, selected_id: selected, intended: state.words.clocks[id].label,
                selected: state.words.clocks[selected].label});
            if (selected === CLOCK_IDS.command) {
                // Settings intercepts the exit Enter before the trial recorder sees it.
                if (!await page.evaluate(() => window.trialDriver.keyboard.settings?.open)) {
                    throw new Error('Unexpected command selection');
                }
                await page.keyboard.press('Enter');
                settingsExits++;
                if (++reopened > 20) throw new Error('Repeated Settings selections');
                continue;
            }
            reopened = 0;
            if (selected === CLOCK_IDS.undo) {
                undos++;
                continue;
            }
            words.push({target, undos, outcome: selected === id ? outcome : 'mistimed-enter',
                committed: state.words.clocks[selected].label});
            break;
        }
    }
    const report = await page.evaluate(() => window.quickClickExperiment.finish());
    if (settingsExits) {
        report.summary.presses += settingsExits;
        report.summary.keystroke_savings_pct = 100 * (1 - report.summary.presses / report.summary.baseline_presses);
    }
    report.simulation = {settings_exits: settingsExits, max_retries_per_word: retries, noise_ms: noiseMs, enter_noise_ms: enterNoiseMs,
        enter_presses: enterPresses, seed: String(seed), words};
    return report;
}

async function main() {
    const {values} = parseArgs({options: {
        url: {type: 'string', default: 'https://quickclick.imagineville.org/'},
        reference: {type: 'string'}, model: {type: 'string', default: 'subword'},
        retries: {type: 'string', default: '1'}, seed: {type: 'string', default: '0'},
        'noise-sd-ms': {type: 'string', default: '0'},
        'noise-ms': {type: 'string'},
        'enter-noise-ms': {type: 'string'},
    }});
    if (!values.reference?.trim() || !['subword', 'ngram', 'legacy'].includes(values.model)) {
        throw new Error('Supply --reference "your phrase" and --model subword, ngram or legacy');
    }
    const timing = {};
    for (const [flag, option] of [['noise-sd-ms', 'noiseSdMs'], ['noise-ms', 'noiseMs'], ['enter-noise-ms', 'enterNoiseMs']]) {
        if (values[flag] === undefined) continue;
        const ms = Number(values[flag]);
        if (!values[flag].trim() || !Number.isFinite(ms) || ms < 0) throw new Error(flag + ' must be a nonnegative number');
        timing[option] = ms;
    }
    const url = new URL(values.url);
    url.searchParams.delete('api');
    url.searchParams.delete('model');
    url.searchParams.set(values.model === 'legacy' ? 'api' : 'model', values.model);
    url.searchParams.set('experiment', '1');
    url.searchParams.set('reference', values.reference);
    url.searchParams.set('seed', values.seed);
    const {chromium} = await import(process.env.QUICKCLICK_PLAYWRIGHT || 'playwright');
    const browser = await chromium.launch({channel: process.env.QUICKCLICK_BROWSER_CHANNEL});
    try {
        const page = await browser.newPage();
        await page.goto(url.href, {waitUntil: 'domcontentloaded'});
        const report = await simulatePhrase(page, {retries: Number(values.retries), seed: values.seed, ...timing});
        console.log(JSON.stringify(report));
    } finally {
        await browser.close();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
