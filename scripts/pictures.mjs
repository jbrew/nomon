// Takes the zoo's pictures. Needs Playwright and cwebp. Run after node scripts/build-site.mjs, from the top of the repo:
// node scripts/pictures.mjs            all of them
// node scripts/pictures.mjs noon spin  only these
import {execFileSync, spawn} from 'node:child_process';
import {readFileSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const {chromium} = await import(process.env.PLAYWRIGHT ?? 'playwright').then(m => m.default ?? m);

const only = process.argv.slice(2), here = 'http://127.0.0.1:8493/';
const server = spawn('python3', ['-m', 'http.server', '8493', '--bind', '127.0.0.1'], {cwd: '_site', stdio: 'ignore'});
await new Promise(done => setTimeout(done, 800));
const browser = await chromium.launch();
try {
    const wanted = JSON.parse(readFileSync('prototypes.json', 'utf8')).filter(p => !only.length || only.includes(p.picture));
    // Four at a time
    await Promise.all([0, 1, 2, 3].map(async lane => {
        for (const {name, picture, open} of wanted.filter((_, i) => i % 4 === lane)) {
            const page = await browser.newPage({viewport: {width: 1120, height: 700}}), file = join(tmpdir(), `${picture}.png`);
            await page.goto(new URL(Object.values(open).at(-1), here).href);
            await page.waitForTimeout(3500);
            // The first press closes a welcome, and the next ones are letters
            for (let i = 0; i < 3; i++) {
                await page.keyboard.press('Space');
                await page.waitForTimeout(1600);
            }
            await page.screenshot({path: file});
            execFileSync('cwebp', ['-quiet', '-q', '80', '-resize', '640', '0', file, '-o', `pictures/${picture}.webp`]);
            rmSync(file);
            await page.close();
            console.log(name);
        }
    }));
} finally {
    await browser.close();
    server.kill();
}
