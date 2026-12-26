// Checks in a browser what people expect of any page, on every page that is ours, with every option of every setting, on a
// desktop and on a phone. Nothing outside the checkout is asked for anything. Needs Playwright:
// node tests/zoo/expectations.mjs             all pages
// node tests/zoo/expectations.mjs hop noon    only these
// BROWSER=webkit node tests/zoo/expectations.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
const {[process.env.BROWSER ?? 'chromium']: type} = await import(process.env.PLAYWRIGHT ?? 'playwright').then(m => m.default ?? m);

const root = new URL('../../', import.meta.url), only = process.argv.slice(2);
const TYPES = {html: 'text/html', mjs: 'text/javascript', js: 'text/javascript', css: 'text/css', json: 'application/json', webp: 'image/webp', png: 'image/png'};
const SCREENS = {
    desktop: {viewport: {width: 1280, height: 800}},
    phone: {viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true},
};
// keys: a switch is used here. switching: a switch chooses a page. frame: the keyboard is in a frame, from somewhere else.
const PAGES = {
    keyboards: {path: '', switching: true},
    games: {path: 'games/', switching: true},
    about: {path: 'about/'},
    presses: {path: 'presses/'},
    keyboard: {path: 'prototypes/keyboard/', keys: true},
    hop: {path: 'prototypes/hop/', keys: true},
    lines: {path: 'prototypes/lines/', keys: true},
    noon: {path: 'prototypes/noon/', keys: true},
    ...Object.fromEntries(['nomon', 'quickclick', 'rowcol'].map(name => [name, {path: `try/?name=${name}`, frame: true}])),
};

const server = createServer(async (request, response) => {
    let path = new URL(request.url, 'http://here').pathname.slice(1);
    if (!path || path.endsWith('/')) path += 'index.html';
    try {
        const file = await readFile(new URL(path, root));
        response.writeHead(200, {'content-type': TYPES[path.split('.').at(-1)] ?? 'application/octet-stream'}).end(file);
    } catch {
        response.writeHead(404).end();
    }
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const here = `http://127.0.0.1:${server.address().port}/`;
const browser = await type.launch({args: type.name() === 'chromium' ? ['--mute-audio'] : []});
let failed = 0;

async function check(what, test) {
    try {
        await test();
        console.log(`  ok    ${what}`);
    } catch (error) {
        failed++;
        console.log(`  FAIL  ${what}\n        ${error.message.split('\n').slice(0, 12).join('\n        ')}`);
    }
}

// Everything a visitor can use that has no name or is outside the window, and labels that don't fit
const faulty = page => page.evaluate(() => {
    const seen = element => element.checkVisibility() && !element.closest('[aria-hidden=true]');
    const all = [...document.querySelectorAll('a, button, select, input, [role=textbox], canvas, iframe')].filter(seen), found = [];
    for (const element of all) {
        const name = element.ariaLabel || element.title || element.labels?.[0]?.innerText || element.innerText, box = element.getBoundingClientRect();
        if (!name?.trim()) found.push(`no name: ${element.outerHTML.slice(0, 80)}`);
        if (box.left < -1 || box.right > innerWidth + 1) found.push(`cut off: ${name}`);
    }
    for (const label of document.querySelectorAll('.clock span')) if (seen(label) && label.getBoundingClientRect().right > label.parentElement.getBoundingClientRect().right + 1) found.push(`too wide for its clock: ${label.innerText}`);
    if (document.documentElement.scrollWidth > innerWidth) found.push('scrolls sideways');
    return found;
});

const isPress = async (page, key = 'Space') => {
    await page.keyboard.down(key);
    const down = await page.evaluate(() => document.body.dataset.down);
    await page.keyboard.up(key);
    return down !== undefined;
};

for (const [name, {path, keys, switching, frame}] of Object.entries(PAGES)) for (const [screen, options] of Object.entries(SCREENS)) {
    if (only.length && !only.includes(name)) continue;
    console.log(`${name}, ${screen}`);
    const context = await browser.newContext(options), page = await context.newPage(), errors = [];
    // SmolLM2 finds no graphics card, and TextSlinger never answers
    await context.addInitScript(() => Object.defineProperty(Navigator.prototype, 'gpu', {value: undefined}));
    await context.route(url => !url.href.startsWith(here), route => route.request().resourceType() === 'document' ? route.fulfill({contentType: 'text/html', body: '<p>elsewhere'}) : route.abort());
    await context.routeWebSocket(/.*/, () => {});
    page.on('pageerror', error => errors.push(error.message));
    const open = async () => {
        await page.goto(here + path);
        await page.waitForTimeout(500);
    };
    const previous = here + (path ? '' : 'games/');
    await page.goto(previous, {waitUntil: 'networkidle'});
    await open();

    await check('everything has a name and is inside the window', async () => assert.deepEqual(await faulty(page), []));
    if (keys) await check('it shows what to press, and that it is down', async () => {
        const label = page.locator('.key:visible').last(), color = () => label.evaluate(element => getComputedStyle(element).backgroundColor);
        assert.ok(await label.isVisible());
        const before = await color();
        await page.keyboard.down('Space');
        const during = await color();
        await page.keyboard.up('Space');
        assert.notEqual(during, before);
    });
    if (switching) await check('a switch shows clocks, and Escape puts the page back', async () => {
        await page.keyboard.press('Space');
        assert.ok(await page.locator('.clock').first().isVisible());
        await page.keyboard.press('Escape');
        assert.equal(await page.locator('.clock').count(), 0);
    });

    // Every option of every menu, and every button in the bar
    await open();
    await page.evaluate(() => {window.isSamePage = true;});
    const height = () => page.evaluate(() => document.querySelector('.bar').offsetHeight), before = await height();
    if (name === 'keyboard') {
        await page.click('#text');
        await page.keyboard.type('room 12 for Zaphod');
        await page.keyboard.press('Enter');
    }
    const written = () => name === 'keyboard' ? page.locator('#written').innerText() : '';
    if (name === 'keyboard') await check('what is typed stays as it was typed', async () => assert.equal(await written(), 'room 12 for Zaphod '));

    const menus = await page.locator('.bar select').evaluateAll(all => all.map((select, i) => ({i, name: select.name || select.labels[0].innerText.split('\n')[0], values: [...select.options].map(({value}) => value)})));
    for (const {i, name: setting, values} of menus) await check(`${setting}: ${values.join(', ')}`, async () => {
        const select = page.locator('.bar select').nth(i);
        for (const value of [...values.slice(1), values[0]]) {
            await select.dispatchEvent('pointerdown');
            await select.focus();
            await select.selectOption(value);
            await page.waitForTimeout(frame ? 250 : 60);
            assert.ok(await page.evaluate(() => window.isSamePage), `${value} loads the page again`);
            assert.equal(await select.inputValue(), value);
            assert.ok(page.url().includes(`=${encodeURIComponent(value)}`), `${value} is not in ${page.url()}`);
            assert.equal(await height(), before, `the bar is higher with ${value}`);
            assert.deepEqual(await faulty(page), []);
            assert.equal(await written() ?? '', name === 'keyboard' ? 'room 12 for Zaphod ' : '');
            if (keys) assert.ok(await isPress(page), `Space goes to the menu after ${value}`);
            if (keys && name === 'keyboard') {
                // Take the letter back
                await page.evaluate(() => {typer.undo(performance.now() / 1000);});
            }
            if (frame) assert.equal(await page.evaluate(() => document.activeElement.tagName), 'IFRAME', 'the keyboard has the keys');
        }
        await select.selectOption(values.at(-1));
        const address = page.url();
        await page.reload();
        await page.waitForTimeout(500);
        assert.equal(await select.inputValue(), values.at(-1), 'a reload loses it');
        assert.equal(page.url(), address);
        if (name === 'keyboard') assert.equal(await written(), 'room 12 for Zaphod ', 'a reload loses the text');
        await select.selectOption(values[0]);
        await page.evaluate(() => {window.isSamePage = true;});
    });

    const speeds = page.locator('.stepper button');
    if (await speeds.count()) await check('Speed: the buttons change it, stop at the ends, and leave the keys to the switches', async () => {
        const speed = async () => Number(await page.locator('#speed').innerText()), first = await speed();
        await page.click('#faster');
        assert.equal(await speed(), first + 1);
        assert.ok(await isPress(page) && await isPress(page, 'Space'));
        assert.equal(await speed(), first + 1, 'Space pressed the button');
        while (await page.locator('#faster').isEnabled()) await page.click('#faster');
        assert.equal(await speed(), 20);
        assert.equal(await height(), before);
        await page.reload();
        await page.waitForTimeout(500);
        assert.equal(await speed(), 20, 'a reload loses it');
    });

    await check('Back goes to the page before', async () => {
        await page.goBack({waitUntil: 'networkidle'});
        assert.equal(page.url(), previous);
    });
    await open();
    await check('a window of another size, and back, leaves everything inside', async () => {
        for (const size of [{width: 844, height: 390}, {width: 360, height: 640}, options.viewport]) {
            await page.setViewportSize(size);
            await page.waitForTimeout(100);
            assert.deepEqual(await faulty(page), [], `${size.width} by ${size.height}`);
        }
    });
    if (keys) await check('a press that the page loses does nothing', async () => {
        const seen = () => page.evaluate(() => document.querySelector('main').innerText);
        const start = await seen();
        await page.keyboard.down('Space');
        await page.waitForTimeout(500);
        const during = await seen();
        await page.evaluate(() => dispatchEvent(new Event('blur')));
        const after = await seen();
        await page.keyboard.up('Space');
        if (name === 'keyboard') assert.equal(after, start);
        else assert.equal(after, during);
    });
    await check('no errors', async () => assert.deepEqual(errors, []));
    await context.close();
}

await browser.close();
server.close();
console.log(failed ? `${failed} failed` : 'All as expected');
process.exitCode = failed ? 1 : 0;
