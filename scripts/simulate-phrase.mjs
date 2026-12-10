// Run one paired-experiment condition through the website's real keyboard and API.
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {CLOCK_IDS} from '../js/oneclick/engine/index.mjs';
import {use_click_offset} from '../js/oneclick/engine/keyboard-config.mjs';

// Key the Gaussian timing error by target position and attempt, so other models'
// earlier completions and retries don't change the timing of later reference words.
function timingError(seed, wordIndex, attempt, letterIndex, sigmaMs) {
    let n = 2166136261;
    for (const c of JSON.stringify([String(seed), wordIndex, attempt, letterIndex])) {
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
export async function simulatePhrase(page, {retries = 1, noiseMs = 0, seed = '0'} = {}) {
    if (!Number.isSafeInteger(retries) || retries < 0) throw new Error('retries must be a nonnegative integer');
    if (!Number.isFinite(noiseMs) || noiseMs < 0) throw new Error('noise-ms must be a nonnegative number');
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
    for (const [wordIndex, target] of reference.split(' ').entries()) {
        let undos = 0;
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
                id = CLOCK_IDS.best;
                outcome = 'top-whole-word';
            } else {
                id = CLOCK_IDS.literal;
                outcome = 'literal-fallback';
            }
            const delay = state.delay_model;
            const offset = use_click_offset && delay.n_samples >= delay.bootstrap_n ? delay.mu : 0;
            await pressClock(page, 'words', id, offset);
            const selected = await page.evaluate(() => window.trialDriver.keyboard.engine_snapshot.last_selection?.id);
            if (selected !== id) throw new Error('Simulated Enter missed its intended clock');
            if (outcome === 'retry') {
                undos++;
                continue;
            }
            words.push({target, undos, outcome, committed: state.words.clocks[id].label});
            break;
        }
    }
    const report = await page.evaluate(() => window.quickClickExperiment.finish());
    report.simulation = {max_retries_per_word: retries, noise_ms: noiseMs, seed: String(seed), words};
    return report;
}

async function main() {
    const {values} = parseArgs({options: {
        url: {type: 'string', default: 'https://quickclick.imagineville.org/'},
        reference: {type: 'string'}, model: {type: 'string', default: 'subword'},
        retries: {type: 'string', default: '1'}, seed: {type: 'string', default: '0'},
        'noise-ms': {type: 'string', default: '0'},
    }});
    if (!values.reference?.trim() || !['subword', 'ngram', 'legacy'].includes(values.model)) {
        throw new Error('Supply --reference "your phrase" and --model subword, ngram or legacy');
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
        const report = await simulatePhrase(page, {retries: Number(values.retries), seed: values.seed,
            noiseMs: Number(values['noise-ms'])});
        console.log(JSON.stringify(report));
    } finally {
        await browser.close();
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
