// Collects the zoo into _site: this branch's pages, the lab's keyboards as lab-pages.mjs changes them, and a copy of each
// teammate's branch that prototypes.json names.
// Run from the top of the repo: node scripts/build-site.mjs
import {execFileSync} from 'node:child_process';
import {cpSync, mkdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {COPIES} from './lab-pages.mjs';

const PAGES = ['index.html', 'prototypes.json', 'icon.png', 'kit', 'prototypes', 'presses', 'pictures', 'games', 'try', 'about', 'html', 'js', 'fonts', 'audio', 'style', 'LICENSE'];
const FROM_BRANCH = ['icon.png', 'html', 'js', 'fonts', 'audio', 'style', 'LICENSE'];
const UPSTREAM = 'https://github.com/nbonaker/Nomon-Quick-Click.git';

rmSync('_site', {recursive: true, force: true});
mkdirSync('_site');
for (const page of PAGES) cpSync(page, `_site/${page}`, {recursive: true});
for (const [copy, [file, change]] of Object.entries(COPIES)) writeFileSync(`_site/${copy}`, change(readFileSync(file, 'utf8')));

for (const {branch} of JSON.parse(readFileSync('prototypes.json', 'utf8'))) {
    if (!branch) continue;
    const folder = `_site/branches/${branch.folder}`;
    mkdirSync(folder, {recursive: true});
    try {
        execFileSync('git', ['cat-file', '-e', branch.commit], {stdio: 'ignore'});
    } catch {
        execFileSync('git', ['fetch', '--depth=1', UPSTREAM, branch.commit], {stdio: 'inherit'});
    }
    const files = execFileSync('git', ['archive', branch.commit, ...FROM_BRANCH], {maxBuffer: 1 << 28});
    execFileSync('tar', ['-x', '-C', folder], {input: files});
}
