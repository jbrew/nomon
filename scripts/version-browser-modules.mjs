// Refresh both static keyboards together. Each browser import has its own cache key,
// including imports that already have an older query string in the source.
import {createHash} from 'node:crypto';
import {readFileSync, writeFileSync} from 'node:fs';
import {posix as path} from 'node:path';

const root = new URL('../', import.meta.url);
const sources = new Map();
const entryTag = /<script [^>]*type="module" src="(\.\.\/js\/[^"?]+)(?:\?[^"]*)?"><\/script>/;
const mapTag = /(<script data-cfasync="false" type="importmap">\s*)[^<]+?(\s*<\/script>)/;

function collect(name) {
    const file = new URL('html/' + name, root);
    const html = readFileSync(file, 'utf8');
    const entry = html.match(entryTag)?.[1];
    if (!entry || !mapTag.test(html)) throw new Error('Missing module entry or import map in ' + name);
    const imports = new Map();
    const visited = new Set();
    function visit(module) {
        if (visited.has(module)) return;
        visited.add(module);
        const code = readFileSync(new URL(module, file), 'utf8').replaceAll('\r\n','\n');
        sources.set(module, code);
        // Relative static imports, re-exports and literal dynamic imports (experiment.mjs).
        const specifiers = /\b(?:from\s*|import\s*(?:\(\s*)?)['"](\.{1,2}\/[^'"]+?\.m?js(?:\?[^'"]*)?)['"]/g;
        for (const [,relative] of code.matchAll(specifiers)) {
            const key = path.join(path.dirname(module), relative);
            const target = key.split('?')[0];
            imports.set(key, target);
            visit(target);
        }
    }
    visit(entry);
    return {file, html, entry, imports};
}

const pages = ['rowcol.html','oneclick.html'].map(collect);
const digest = createHash('sha256');
for (const name of [...sources.keys()].sort()) {
    digest.update(name).update('\0').update(sources.get(name)).update('\0');
}
const version = digest.digest('hex').slice(0,12);
for (const {file, html, entry, imports} of pages) {
    const entries = [...imports.keys()].sort().map(key => [key, imports.get(key) + '?v=' + version]);
    const map = JSON.stringify({imports:Object.fromEntries(entries)},null,4);
    const updated = html.replace(mapTag, (_, open, close) => open + map + close)
        .replace(entryTag, tag => tag.replace(/src="[^"]+"/, 'src="' + entry + '?v=' + version + '"'));
    if (updated === html) continue;
    if (process.argv.includes('--check')) {
        console.error('Stale module URLs in ' + path.basename(file.pathname) + '. Run npm run version:modules.');
        process.exitCode = 1;
    } else {
        writeFileSync(file, updated);
        console.log(path.basename(file.pathname), version, entries.length + 1, 'modules');
    }
}
