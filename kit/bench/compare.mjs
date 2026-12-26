// How fast a few simulated people type the same sentences on every keyboard, and the fastest that any clocks could be.
//     node kit/bench/compare.mjs                 about four minutes, at the speeds in speeds.json
//     node kit/bench/compare.mjs --find          finds each person's best speed on every keyboard first, about ten minutes
//     node kit/bench/compare.mjs person.jsonl    they press as early and late as in a recording from the Presses page
// --list gives the keyboards guesses by how common a word is, in place of SmolLM2's.
import {readFileSync, writeFileSync} from 'node:fs';
import {runAll, sentences} from './pool.mjs';
import {limit, needed, fastest} from './limit.mjs';
import {aimed, read, summary} from '../recordings.mjs';

const PEOPLE = {
    precise: {sd: 0.06, look: 0.5, lapses: 0.02},
    middle: {sd: 0.12, look: 0.7, lapses: 0.05},
    // Fitted to the speed and presses of the 13 people who typed with Nomon in Bonaker et al., CHI 2022
    study: {sd: 0.25, look: 1.1, lapses: 0.15},
};
const quickclick = (name, layout, switches = 2) => [`QuickClick, ${name}`, 'quickclick', {layout, switches}];
const BOARDS = [
    quickclick('top', 'top'), quickclick('top 5', 'top5'), quickclick('top 6', 'top6'), quickclick('likely words', 'likely'), quickclick('end of word', 'eow'), quickclick('spin', 'spin'),
    quickclick('top, one switch taking turns', 'top', 1), quickclick('top, one switch and a long press', 'top', 'hold'), quickclick('top, group clocks', 'top', 'groups'),
    ...['spread', 'soonest', 'balanced'].flatMap(order => [[2, 'two switches'], ['hold', 'one switch']].map(([switches, name]) => [`Long press, ${order}, ${name}`, 'longpress', {order, switches}])),
    ['Nomon', 'nomon', {}], ['Row and column, 3 words', 'rowcol', {words: 3}], ['Row and column, 7 words', 'rowcol', {words: 7}],
];
const SEEDS = [11, 12, 13], AGAIN = 14; // of the measurement, and how many sentences each speed is tried with

const options = process.argv.slice(2), files = options.filter(option => !option.startsWith('--')), guesses = options.includes('--list') ? 'list' : 'model';
const people = files.length ? Object.fromEntries(files.map(file => {
    const pressed = aimed(read(readFileSync(file, 'utf8'))).filter(({kind}) => kind === 'letter' || kind === 'press').map(({late}) => late), {within} = summary(pressed);
    return [file, {...PEOPLE.middle, pressed, sd: within / 1.645}]; // nine of ten are within 1.645 sd
})) : PEOPLE;
const speedsAt = new URL('speeds.json', import.meta.url), cases = Object.entries(people).flatMap(([who, person]) => BOARDS.map(([name, kind, settings]) => ({who, person, name, kind, settings})));
const jobFor = ({kind, settings, person}, speeds, seed = 1) => ({kind, settings: {...settings, ...speeds}, person, guesses, seed});

// The speed at which each case has the most words a minute: a few speeds over the whole range, then the ones around the best
async function findSpeeds() {
    const start = performance.now(), took = () => console.error(`${Math.round((performance.now() - start) / 1000)} s`);
    const tried = cases.map(() => new Map());
    const run = async speedsFor => {
        const list = cases.flatMap((c, i) => speedsFor(c, best(i)).map(speeds => [i, speeds])).filter(([i, speeds]) => !tried[i].has(JSON.stringify(speeds)));
        const results = await runAll(list.map(([i, speeds]) => jobFor(cases[i], speeds)), {count: AGAIN});
        list.forEach(([i, speeds], k) => tried[i].set(JSON.stringify(speeds), {speeds, wpm: results[k].wpm}));
        took();
    };
    const best = i => [...tried[i].values()].sort((a, b) => b.wpm - a.wpm)[0]?.speeds;
    const range = [0, 3, 6, 9, 12, 15, 18, 20], held = speed => Math.min(20, Math.max(0, speed));
    await run(({kind}) => kind === 'quickclick' ? range.map(letters => ({letters, words: held(letters + 3)})) : kind === 'longpress' ? [-4, -2, 0, 2, 4].map(speed => ({speed}))
        : kind === 'nomon' ? range.map(speed => ({speed})) : range.flatMap(speed => [2, 5, 7, 9].map(extra => ({speed, extra}))));
    await run(({kind}, {letters}) => kind === 'quickclick' ? range.map(words => ({letters, words})) : []);
    await run((c, speeds) => Object.keys(speeds).filter(key => key !== 'extra').flatMap(key => [-1, 1].map(step => ({...speeds, [key]: c.kind === 'longpress' ? speeds[key] + step : held(speeds[key] + step)}))));
    return cases.map((_, i) => best(i));
}

const saved = JSON.parse(readFileSync(speedsAt)), nameOf = ({who, name}) => `${who}: ${name}`;
const found = options.includes('--find') || files.length ? await findSpeeds() : cases.map(c => saved[nameOf(c)]);
if (options.includes('--find') && !files.length) writeFileSync(speedsAt, JSON.stringify(Object.fromEntries(cases.map((c, i) => [nameOf(c), found[i]])), null, 1) + '\n');
const results = await runAll(cases.flatMap((c, i) => SEEDS.map(seed => jobFor(c, found[i], seed))));
const need = needed(sentences, guesses);
for (const [who, person] of Object.entries(people)) {
    console.log(`\n${who}: at most ${[1, 2].map(switches => `${fastest(need, limit(person, switches)).toFixed(1)} words a minute with ${switches === 1 ? 'one switch' : 'two switches'}`).join(', ')}`);
    console.log(`${'keyboard'.padEnd(46)}words/min  wrong  presses/word  speed`);
    cases.forEach((c, i) => {
        if (c.who !== who) return;
        const runs = results.slice(SEEDS.length * i, SEEDS.length * (i + 1)), mean = key => runs.reduce((sum, run) => sum + run[key], 0) / runs.length;
        console.log(`${c.name.padEnd(46)}${mean('wpm').toFixed(1).padStart(9)}${(100 * mean('wrong')).toFixed(1).padStart(6)}%${mean('perWord').toFixed(1).padStart(14)}  ${Object.entries(found[i]).map(entry => entry.join(' ')).join(', ')}`);
    });
}
