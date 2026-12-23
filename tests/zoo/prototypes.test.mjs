import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, readdirSync, readFileSync} from 'node:fs';

const root = new URL('../../', import.meta.url), has = path => existsSync(new URL(path, root));
const prototypes = JSON.parse(readFileSync(new URL('prototypes.json', root)));

for (const p of prototypes) test(`${p.name}: complete, and its pages and picture are there`, () => {
    for (const key of ['name', 'by', 'idea', 'source', 'picture']) assert.ok(typeof p[key] === 'string' && p[key], key);
    assert.ok(['keyboard', 'game'].includes(p.kind));
    assert.ok(Object.keys(p.open).length && Object.keys(p.open).every(count => ['1', '2'].includes(count)));
    assert.ok(has(`pictures/${p.picture}.webp`), 'run node scripts/pictures.mjs ' + p.picture);
    for (const address of Object.values(p.open)) {
        if (address.startsWith('https://')) continue;
        const path = address.split('?')[0];
        if (p.branch) assert.ok(path.startsWith(`branches/${p.branch.folder}/`) && /^[0-9a-f]{40}$/.test(p.branch.commit));
        else assert.ok(has(path.endsWith('/') ? path + 'index.html' : path), path);
    }
});

test('every folder in prototypes/ is in prototypes.json', () => {
    const listed = prototypes.flatMap(p => Object.values(p.open)).join('\n');
    for (const entry of readdirSync(new URL('prototypes/', root), {withFileTypes: true})) {
        if (entry.isDirectory()) assert.ok(listed.includes(`prototypes/${entry.name}/`), entry.name);
    }
});
