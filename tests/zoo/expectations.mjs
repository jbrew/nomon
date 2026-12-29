// Checks in a browser what people expect of any page, on every page that is ours, with every option of every setting, on a
// desktop and on a phone. Nothing outside the checkout is asked for anything. Needs Playwright:
// node tests/zoo/expectations.mjs             all pages
// node tests/zoo/expectations.mjs hop noon    only these
// BROWSER=webkit node tests/zoo/expectations.mjs
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {COPIES} from '../../scripts/lab-pages.mjs';
const {[process.env.BROWSER ?? 'chromium']: type} = await import(process.env.PLAYWRIGHT ?? 'playwright').then(m => m.default ?? m);

const root = new URL('../../', import.meta.url), only = process.argv.slice(2);
const TYPES = {html: 'text/html', mjs: 'text/javascript', js: 'text/javascript', css: 'text/css', json: 'application/json', webp: 'image/webp', png: 'image/png'};
const SCREENS = {
    desktop: {viewport: {width: 1280, height: 800}},
    phone: {viewport: {width: 360, height: 740}, isMobile: true, hasTouch: true}, // as narrow as most Android phones
};
// keys: a switch is used here. switching: a switch chooses a page. frame: the keyboard is in a frame, and is the lab's.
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
        const [source, change] = COPIES[path] ?? [path];
        const file = change ? change(await readFile(new URL(source, root), 'utf8')) : await readFile(new URL(source, root));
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

// What only one page has, checked on a desktop
const inKeyboard = (page, use, value) => page.frames()[1].evaluate(async ([use, value]) =>
    new Function('keyboard', 'value', use)((await import(document.querySelector('script[id$=-module]').src)).keyboard, value), [use, value]);
const keepsText = values => async page => {
    await inKeyboard(page, 'keyboard.typed = value', 'hello there ');
    const change = async value => {
        const arrived = page.waitForEvent('framenavigated', frame => frame !== page.mainFrame());
        await page.locator('.bar select').first().selectOption(value);
        await arrived;
    };
    for (const value of values) await change(value); // without a wait
    for (const value of values) {
        await change(value);
        await page.frames()[1].waitForLoadState();
        assert.equal(await inKeyboard(page, 'return keyboard.typed'), 'hello there ', value);
    }
};
const DETAILS = {
    quickclick: {
        'a change of layout keeps the text': keepsText(['top', 'spin', 'original']),
        'the browser gets every key but the switches, and a switch that stays down is one press': async page => {
            await page.keyboard.press('Space'); // closes the instructions
            const seen = await page.frames()[1].evaluate(() => {
                let reached;
                addEventListener('keydown', () => {reached = true;});
                return [['Tab'], ['r', {metaKey: true}], [' '], [' ', {repeat: true}]].map(([key, init]) => {
                    const event = new KeyboardEvent('keydown', {key, bubbles: true, cancelable: true, ...init});
                    reached = false;
                    document.body.dispatchEvent(event);
                    return {reached, kept: event.defaultPrevented};
                });
            });
            const forBrowser = {reached: false, kept: false};
            assert.deepEqual(seen, [forBrowser, forBrowser, {reached: true, kept: true}, {reached: false, kept: true}]);
        },
        'Enter shows a demo, and its last button the keyboard again': async page => {
            const arrives = (address, act) => Promise.all([page.waitForEvent('framenavigated', frame => frame.url() === here + address), act()]);
            await arrives('html/quickclick_tutorial.html', () => page.keyboard.press('Enter'));
            await page.frames()[1].waitForLoadState();
            await arrives('html/oneclick.html', () => page.frames()[1].evaluate(() => document.querySelector('.cta-btn').click()));
        },
        "a model that can't run gives its place to the usual one, and says why": async page => {
            await page.locator('.bar select').nth(2).selectOption('smollm2');
            await page.locator('.bar output', {hasText: "This browser can't run SmolLM2"}).waitFor();
            assert.equal(await page.locator('.bar select').nth(2).inputValue(), 'textslinger');
            await page.locator('.bar select').first().selectOption('top');
            assert.equal(await page.locator('.bar output').innerText(), '');
        },
        'RCS Keyboard goes to the page for it': async page => {
            await page.keyboard.press('Space');
            await page.frames()[1].locator('#send_button').click();
            await page.locator('h1', {hasText: 'Row and column scanning'}).waitFor();
        },
    },
    rowcol: {
        'a change of keys keeps the text': keepsText(['emoji', 'letters']),
        'the button for emoji changes the setting': async page => {
            await page.frames()[1].locator('#session_button').click();
            assert.equal(await page.locator('.bar select').first().inputValue(), 'emoji');
        },
    },
    presses: {
        'a middle that rounds to zero has no sign': async page => {
            const lines = [{type: 'session', prototype: 'noon'}, {type: 'noon', action: 'press', period_s: 4, late_s: -0.001}];
            await page.setInputFiles('#open', {name: 'one.jsonl', mimeType: 'text/plain', buffer: Buffer.from(lines.map(line => JSON.stringify(line)).join('\n'))});
            assert.equal(await page.locator('tbody td').nth(2).innerText(), '0.00 s');
        },
    },
    keyboard: {
        'the menu for a rest waits until the switch is up': async page => {
            await page.clock.install();
            await page.reload();
            await page.waitForFunction(() => window.typer);
            await page.keyboard.down('Space');
            await page.clock.runFor(21000);
            const menu = page.locator('.rest');
            assert.ok(!await menu.isVisible());
            await page.keyboard.up('Space');
            await page.clock.runFor(19000);
            assert.ok(!await menu.isVisible());
            await page.clock.runFor(2000);
            assert.ok(await menu.isVisible());
        },
        'a press as the menu comes up is for the clocks, and one soon after it only closes the menu': async page => {
            await page.clock.install();
            await page.reload();
            await page.waitForFunction(() => window.typer);
            const menu = page.locator('.rest'), pressed = () => page.evaluate(() => typer.presses.length);
            // With the time that the clock gives, which an event from the browser wouldn't have
            const press = () => page.evaluate(() => ['keydown', 'keyup'].forEach(type => {
                const event = new KeyboardEvent(type, {key: ' ', bubbles: true, cancelable: true});
                Object.defineProperty(event, 'timeStamp', {value: performance.now()});
                document.body.dispatchEvent(event);
            }));
            const rest = async () => {
                for (let i = 0; i < 100 && !await menu.isVisible(); i++) await page.clock.runFor(250);
                assert.ok(await menu.isVisible());
            };
            await press();
            await rest();
            assert.ok(await page.locator('body.resting main').evaluate(main => getComputedStyle(main).transitionProperty === 'opacity'));
            await page.clock.runFor(700);
            await press();
            assert.ok(!await menu.isVisible());
            assert.equal(await pressed(), 2);
            await rest();
            await page.clock.runFor(1300);
            await press();
            assert.ok(!await menu.isVisible());
            assert.equal(await pressed(), 2);
            assert.equal(await page.locator('#speed').innerText(), 'auto');
            assert.ok(page.url().includes('keyboard'));
        },
        'delete says which letters it takes back': async page => {
            await page.evaluate(() => typer.type('hel', performance.now() / 1000));
            await page.keyboard.press('Space');
            assert.match(await page.locator('#words .undo').innerText(), /^⌫ hel.$/);
        },
    },
    hop: {
        'a game starts with a pad in reach, however the pads fall': async page => {
            await page.addInitScript(() => {Math.random = () => 458 / 4096;});
            await page.reload();
            await page.waitForFunction(() => window.game);
            assert.ok(await page.evaluate(() => game.near.length));
        },
        'the pond has no end, and no pad comes or goes in sight': async page => {
            await page.setViewportSize({width: 1920, height: 650});
            await page.waitForTimeout(100);
            for (let hop = 0; hop < 3; hop++) {
                await page.evaluate(() => {window.before = new Set(game.pads);});
                await page.keyboard.press('Space');
                await page.waitForFunction(() => !game.hopping);
                assert.deepEqual(await page.evaluate(() => {
                    const {clientWidth: width, clientHeight: height} = document.querySelector('canvas'), unit = Math.min(width, height) / 9.4;
                    const isSeen = pad => Math.abs(pad.x - game.frog.x) < width / 2 / unit && Math.abs(pad.y - game.frog.y) < height / 2 / unit;
                    const after = new Set(game.pads), sides = game.pads.map(pad => (pad.x - game.frog.x) * unit);
                    return {came: [...after].filter(pad => isSeen(pad) && !before.has(pad)).length, went: [...before].filter(pad => isSeen(pad) && !after.has(pad)).length,
                        isWide: Math.min(...sides) < -width / 2 && Math.max(...sides) > width / 2};
                }), {came: 0, went: 0, isWide: true});
            }
        },
    },
    lines: {
        'the clocks are as large as they can be, across the whole window': async page => {
            await page.setViewportSize({width: 1440, height: 650});
            await page.waitForTimeout(100);
            const [left, right] = await page.evaluate(() => {
                const boxes = [...document.querySelectorAll('#letters .clock')].filter(clock => clock.checkVisibility()).map(clock => clock.getBoundingClientRect());
                return [Math.min(...boxes.map(box => box.left)), innerWidth - Math.max(...boxes.map(box => box.right))];
            });
            assert.ok(Math.abs(left - right) < 2, `${left} left of the clocks and ${right} right of them`);
        },
        'a letter that was missed stays gray, and the guess is under the line': async page => {
            await page.clock.setFixedTime(new Date(2026, 11, 26, 12));
            await page.reload();
            await page.waitForFunction(() => window.game);
            const colors = [];
            for (const id of [8, 25]) { // i, which the word starts with, and z
                await page.evaluate(id => {game.typer.start(performance.now() / 1000); game.typer.noon = game.typer.noon.map((noon, i) => noon && performance.now() / 1000 + (i === id ? 0 : 2));}, id);
                await page.keyboard.press('Space');
                colors.push(await page.evaluate(() => {
                    const now = document.querySelector('.now'), color = element => getComputedStyle(element).color;
                    return {first: color(now.firstElementChild) === color(now.querySelector('u') ?? document.body), typed: now.querySelectorAll('b').length};
                }));
            }
            assert.deepEqual(colors.map(({typed}) => typed), [1, 0]);
        },
        'a wrong word is cleared once, and the next try stays': async page => {
            // The line that this day starts with, whose first word is "it"
            await page.clock.setFixedTime(new Date(2026, 11, 26, 12));
            await page.reload();
            await page.waitForFunction(() => window.game);
            const pressed = () => page.evaluate(() => game.typer.presses.length);
            await page.evaluate(() => {for (let i = 0; i < 4; i++) game.typer.pressLetter(performance.now() / 1000);});
            await page.keyboard.press('Space');
            await page.waitForTimeout(400);
            await page.keyboard.press('Space');
            await page.waitForFunction(() => !game.typer.presses.length);
            // For z, so that the word isn't done
            await page.evaluate(() => {game.typer.noon = game.typer.noon.map((noon, i) => noon && performance.now() / 1000 + (i === 25 ? 0 : 2));});
            await page.keyboard.press('Space');
            assert.equal(await pressed(), 1);
            await page.waitForTimeout(500);
            assert.equal(await pressed(), 1);
        },
    },
    noon: {
        'how early or late a press was fits on one line in the clock': async page => {
            await page.evaluate(() => {game.round.noon = performance.now() / 1000 - 0.49 * game.round.period;});
            await page.keyboard.press('Space');
            const [height, line, width, ring] = await page.evaluate(() => {
                const label = document.querySelector('#stage > .clock span'), box = label.getBoundingClientRect();
                return [box.height, parseFloat(getComputedStyle(label).lineHeight), box.width, document.querySelector('#stage > .clock .ring').getBoundingClientRect().width];
            });
            assert.ok(height < 1.5 * line && width < 0.85 * ring, `${width} by ${height}, in a ring of ${ring}`);
        },
    },
};

for (const [name, {path, keys, switching, frame}] of Object.entries(PAGES)) for (const [screen, options] of Object.entries(SCREENS)) {
    if (only.length && !only.includes(name)) continue;
    console.log(`${name}, ${screen}`);
    const context = await browser.newContext(options), page = await context.newPage(), errors = [];
    // SmolLM2 finds no graphics card, TextSlinger never answers, and there is no sound
    await context.addInitScript(() => {
        Object.defineProperty(Navigator.prototype, 'gpu', {value: undefined});
        HTMLMediaElement.prototype.play = async () => {};
    });
    const empty = route => route.fulfill({contentType: 'text/html', body: '<p>elsewhere'}), labs = url => url.href.startsWith(`${here}html/`);
    await context.route(url => !url.href.startsWith(here), route => route.request().resourceType() === 'document' ? empty(route) : route.abort());
    await context.route(labs, empty);
    await context.routeWebSocket(/.*/, () => {});
    page.on('pageerror', error => {
        // Safari's engine can run the last module of a page that it has already left, whose document is empty
        if (type.name() !== 'webkit' || !/id.*keep-text\.mjs/s.test(error.stack)) errors.push(error.message);
    });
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
        // The steps from the speed that suits someone's timing, or a number up to 20
        const speed = async () => Number((await page.locator('#speed').innerText()).replace('auto', 0).replace('−', '-')), first = await speed(), most = first ? 20 : 9;
        await page.click('#faster');
        assert.equal(await speed(), first + 1);
        assert.ok(await isPress(page) && await isPress(page, 'Space'));
        assert.equal(await speed(), first + 1, 'Space pressed the button');
        while (await page.locator('#faster').isEnabled()) await page.click('#faster');
        assert.equal(await speed(), most);
        assert.equal(await height(), before);
        await page.reload();
        await page.waitForTimeout(500);
        assert.equal(await speed(), most, 'a reload loses it');
    });

    await check('Back goes to the page before', async () => {
        await page.goBack({waitUntil: 'networkidle'});
        assert.equal(page.url(), previous);
    });
    await open();
    await check('a window of another size, and back, leaves everything inside', async () => {
        for (const size of [{width: 844, height: 390}, {width: 320, height: 568}, options.viewport]) {
            await page.setViewportSize(size);
            await page.waitForTimeout(100);
            assert.deepEqual(await faulty(page), [], `${size.width} by ${size.height}`);
        }
    });
    if (frame && screen === 'phone') await check("the buttons press the keyboard's keys, and a link that a key opens starts from the keyboard's address", async () => {
        const inside = page.frames()[1];
        await inside.evaluate(() => {
            window.pressed = [];
            for (const type of ['keydown', 'keyup']) document.addEventListener(type, ({key}) => pressed.push([type, key]));
        });
        const buttons = page.locator('[data-key]:visible'), keys = await buttons.evaluateAll(all => all.map(({dataset}) => dataset.key));
        assert.deepEqual(keys, name === 'quickclick' ? [' ', 'Enter'] : [' ']);
        for (let i = 0; i < keys.length; i++) await buttons.nth(i).tap();
        await inside.waitForFunction(count => pressed.length === count, 2 * keys.length);
        assert.deepEqual(await inside.evaluate(() => pressed), keys.flatMap(key => [['keydown', key], ['keyup', key]]));
        assert.equal(await page.evaluate(() => document.activeElement.tagName), 'IFRAME');
        const folder = new URL('.', inside.url()).href;
        await inside.evaluate(() => document.addEventListener('keydown', () => {location.href = 'another.html';}));
        await Promise.all([page.waitForEvent('framenavigated'), buttons.first().tap()]);
        assert.equal(page.frames()[1].url(), `${folder}another.html`);
    });
    if (screen === 'desktop') {
        await check('the bar is one row in a window 1100 wide', async () => {
            await page.setViewportSize({width: 1100, height: 650});
            assert.ok(await height() < 60);
            await page.setViewportSize(options.viewport);
        });
        await context.unroute(labs); // these are about the lab's pages too
        for (const [what, test] of Object.entries(DETAILS[name] ?? {})) await check(what, async () => {
            await open();
            await test(page);
        });
        await page.setViewportSize(options.viewport);
        await open();
    }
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
