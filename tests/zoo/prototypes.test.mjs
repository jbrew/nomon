import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';
import {PAGES, withSmolLM2} from '../../scripts/smollm2-pages.mjs';

const root = new URL('../../', import.meta.url), has = path => existsSync(new URL(path, root));
const prototypes = JSON.parse(readFileSync(new URL('prototypes.json', root)));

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
            assert.ok(!option.page || Object.values(PAGES).includes(option.page), option.page);
        }
    }
    // Every page here that isn't on another site is in a branch that the site includes a copy of
    const addresses = [p.address, ...p.settings.flatMap(({options}) => options.flatMap(({address}) => address ?? []))];
    for (const address of addresses.filter(address => !address.startsWith('https://'))) {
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
    for (const page of Object.keys(PAGES)) {
        const html = readFileSync(new URL(page, root), 'utf8'), {imports} = JSON.parse(withSmolLM2(html).match(/type="importmap">([^<]+)</)[1]);
        const changed = Object.entries(imports).filter(([from, to]) => !html.includes(`"${from}": "${to}"`));
        assert.deepEqual(changed, [['../js/oneclick/vendor/textslinger/client.mjs', '../kit/smollm2-client.mjs']]);
    }
    assert.throws(() => withSmolLM2('<html></html>'));
});
