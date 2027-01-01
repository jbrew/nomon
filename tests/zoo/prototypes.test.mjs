import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {ask} from '../../kit/ask-again.mjs';
import {COPIES, fromLiveServer, withSmolLM2, withText, startingWithText} from '../../scripts/lab-pages.mjs';

const root = new URL('../../', import.meta.url), has = path => existsSync(new URL(path, root));
const prototypes = JSON.parse(readFileSync(new URL('prototypes.json', root)));

// Whether a page is one of the site's copies, or its script is
const isCopied = page => page in COPIES || page.startsWith('html/') && [...readFileSync(new URL(page, root), 'utf8').matchAll(/type="module" src="\.\.\/([^"]+)"/g)].some(([, script]) => script in COPIES);

for (const p of prototypes) test(`${p.name}: complete, and its pages and picture are there`, () => {
    for (const key of ['id', 'name', 'open', 'source']) assert.ok(typeof p[key] === 'string' && p[key], key);
    assert.ok(['keyboard', 'game'].includes(p.kind));
    assert.ok(has(`pictures/${p.id}.webp`), 'run node scripts/pictures.mjs ' + p.id);
    const path = p.open.split('?')[0];
    assert.ok(has(path.endsWith('/') ? path + 'index.html' : path), path);
    assert.equal(p.open.startsWith('try/'), 'address' in p);
    if (!p.address) return;
    assert.equal(p.open, `try/?name=${p.id}`);
    for (const {id, name, options} of p.settings) {
        assert.ok(id && name && options.length > 1);
        assert.equal(new Set(options.map(({value}) => value)).size, options.length);
        for (const option of options) {
            assert.ok(option.value && option.name && !(option.query && option.address));
            assert.ok(!option.page || option.page in COPIES, option.page);
        }
    }
    // Every page here that isn't on another site is one of the site's copies, or in a branch that the site includes a copy of
    const addresses = [p.address, ...p.settings.flatMap(({options}) => options.flatMap(({address}) => address ?? []))];
    for (const address of addresses.filter(address => !address.startsWith('https://') && !isCopied(address.split('?')[0]))) {
        assert.ok(address.startsWith(`branches/${p.branch.folder}/`) && /^[0-9a-f]{40}$/.test(p.branch.commit), address);
    }
});

test('every keyboard with SmolLM2 has it under Model', () => {
    const settings = prototypes.flatMap(({settings = []}) => settings).filter(({options}) => options.some(({value}) => value === 'smollm2'));
    assert.deepEqual(settings.map(({id, name}) => [id, name]), [['model', 'Model'], ['model', 'Model']]);
    assert.match(readFileSync(new URL('prototypes/keyboard/index.html', root), 'utf8'), /<label>Model <select (id|name)="model">.*"smollm2"/);
});

test('names in addresses are different', () => {
    assert.equal(new Set(prototypes.map(({id}) => id)).size, prototypes.length);
});

test('every folder in prototypes/ is in prototypes.json', () => {
    const listed = prototypes.map(p => p.open).join('\n');
    for (const entry of readdirSync(new URL('prototypes/', root), {withFileTypes: true})) {
        if (entry.isDirectory()) assert.ok(listed.includes(`prototypes/${entry.name}/`), entry.name);
    }
});

test('the lab\'s keyboards list the client that SmolLM2 takes the place of', () => {
    for (const page of ['html/oneclick.html', 'html/rowcol.html']) {
        const html = readFileSync(new URL(page, root), 'utf8'), {imports} = JSON.parse(withSmolLM2(html).match(/type="importmap">([^<]+)</)[1]);
        const changed = Object.entries(imports).filter(([from, to]) => !html.includes(`"${from}": "${to}"`));
        assert.deepEqual(changed, [['../js/oneclick/vendor/textslinger/client.mjs', '../kit/smollm2-client.mjs']]);
    }
    assert.throws(() => withSmolLM2('<html></html>'));
});

test('the lab\'s files still have what the site\'s copies change', () => {
    for (const [file, change] of Object.values(COPIES)) {
        const lab = readFileSync(new URL(file, root), 'utf8');
        assert.notEqual(change(lab), lab);
    }
    assert.throws(() => withText('<html></html>'));
    assert.throws(() => startingWithText('let typed;'));
});

test('QuickClick\'s engine goes on from a text, and Undo takes back its last word', async () => {
    const engine = new URL('js/oneclick/engine/', root);
    const code = startingWithText(readFileSync(new URL('session.mjs', engine), 'utf8')).replaceAll("from './", `from '${engine}`);
    const {createOneClickEngine} = await import(`data:text/javascript,${encodeURIComponent(code)}`);
    globalThis.kept = {typed: 'hello there ', history: ['', 'hello ']};
    const session = createOneClickEngine({letterModel: 'trigram'});
    const [{left, wordRevision}] = session.dispatch({type: 'initialize', time: 0}).effects;
    assert.equal(left, 'hello there ');
    const {snapshot} = session.dispatch({type: 'prediction-response', wordRevision, data: {prefix: [], best: []}, time: 0});
    assert.equal(snapshot.typed, 'hello there ');
    // Undo is the only word clock
    assert.equal(session.dispatch({type: 'enter', time: 0.1}).snapshot.typed, 'hello ');
    delete globalThis.kept;
});

test('every key in Nomon has a chance, by what the lab\'s server answers', async () => {
    const folder = new URL('js/nomon/', root);
    const code = fromLiveServer(readFileSync(new URL('lm.js', folder), 'utf8')).replace(/from (['"])(\.[^'"]+)\1/g, (_, quote, path) => `from '${new URL(path, folder)}'`);
    const {LanguageModel} = await import(`data:text/javascript,${encodeURIComponent(code)}`), {key_chars} = await import(new URL('kconfig.js', folder));
    const results = [...'abcdefghijklmnopqrstuvwxyz\'.,!?', '<sp>'].map(text => ({text, logProb: -1.5}));
    const chances = LanguageModel.prototype.format_chars(results);
    assert.equal(chances.length, key_chars.length);
    assert.ok(chances.every(Number.isFinite));
});

test('Nomon asks for its guesses until the server answers, and says when it can\'t be reached', async t => {
    t.mock.timers.enable({apis: ['setTimeout']});
    const page = () => new Response('<!doctype html>'), none = () => { throw new TypeError('Failed to fetch'); };
    const answers = [page, none, () => new Response('', {status: 503}), () => Response.json({results: ['a']})], said = [], got = [];
    t.mock.method(globalThis, 'fetch', async () => answers.shift()());
    Object.assign(globalThis, {parent: {postMessage: ({trouble}) => said.push(trouble)}, location: {origin: ''}});
    const asked = ask('', (...answer) => got.push(answer), 'word_base');
    for (const seconds of [1, 2, 4]) {
        await new Promise(setImmediate);
        t.mock.timers.tick(1000 * seconds);
    }
    await asked;
    assert.deepEqual(got, [[{results: ['a']}, 'word_base']]);
    assert.deepEqual(said, ["Can't reach the language model", "Can't reach the language model", '']);
    answers.push(none);
    await ask('', assert.fail, 'word_future_char');
    assert.equal(answers.length, 0);
});
