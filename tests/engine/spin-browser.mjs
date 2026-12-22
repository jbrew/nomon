import assert from 'node:assert/strict';
import {CLOCK_IDS} from '../../js/oneclick/engine/index.mjs';

export async function checkSpin(browser, origin, mockTextSlinger, aimAt) {
    const page = await browser.newPage({viewport:{width:1280, height:820}});
    page.setDefaultTimeout(10000);
    const errors = [], requests = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('https://**/*', route => route.abort());
    const mock = await mockTextSlinger(page, 'subword', requests, request => {
        if (!request.input_events.length) return ['the','a','i','is','you'];
        if (request.lane === 'spin-0') return ['catch','cats','car'];
        return [[],['a','i'],['at','in'],['cat','can'],['cats','cars']][request.input_events.length];
    });
    const ready = () => page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
    const active = () => page.evaluate(() => [...testKeyboard.clockgrid.wordClocks.values()].map(c => c.text));
    const state = () => page.evaluate(() => testKeyboard.engine_snapshot);
    const press = async id => {
        await aimAt(page, id);
        await page.keyboard.press('Enter');
        await ready();
    };
    const open = async query => {
        await page.goto(origin + '/html/oneclick.html?layout=spin&letterSpeed=2&wordSpeed=5&experiment=1&reference=cat' + query);
        await page.evaluate(async () => {
            const mod = await import(document.getElementById('quickclick-module').src);
            clearInterval(mod.animationTimer);
            window.testKeyboard = mod.keyboard;
            testKeyboard.audio_checkbox.checked = false;
        });
        await page.waitForFunction(() => testKeyboard.full_init);
    };
    await open('&spinPenalty=0.5');
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#instructions-overlay').isVisible(),true);
    await page.keyboard.press('Space');
    assert.equal((await state()).spin.penalty,0.5);
    assert.deepEqual(await active(), ['the','a','i','is']);
    assert.equal(await page.evaluate(() => testKeyboard.settings),null);
    mock.holdNext = true;
    await page.keyboard.press('Space');
    await page.waitForFunction(() => quickClickExperiment.report().requests.some(
        r => r.lane === 'spin-1' && r.status === 'accepted'));
    assert.equal((await state()).word_response_complete,false);
    await page.keyboard.press('Enter');
    assert.equal((await state()).typed,'');
    mock.release();
    await ready();
    assert.deepEqual(await active(), ['catch','cats','a','i','Undo spelling']);
    mock.holdNext = true;
    await page.keyboard.press('Space');
    await page.waitForFunction(() => quickClickExperiment.report().requests.some(
        r => r.lane === 'spin-2' && r.status === 'accepted'));
    await page.keyboard.press('Space');
    await ready();
    mock.release();
    await page.waitForFunction(() => quickClickExperiment.report().requests.some(r => r.status === 'superseded'));
    assert.deepEqual(requests.slice(-4).map(r => r.lane),['spin-0','spin-1','spin-2','spin-3']);
    // The two-letter candidate is one press into a second pass. Its
    // half-weight score (-0.1 + log(0.5)) beats the second longer word (-1.1).
    assert.deepEqual(await active(), ['catch','at','cat','can','Undo spelling']);
    assert.equal((await state()).literal_word,null);
    if (process.env.QC_SPIN_SCREENSHOT) await page.screenshot({path:process.env.QC_SPIN_SCREENSHOT});
    await press(2);
    assert.equal((await state()).typed,'cat ');
    assert.deepEqual(await active(), ['the','a','i','is','Undo “cat”']);
    await page.keyboard.press('Space');
    await ready();
    await press(CLOCK_IDS.undo);
    assert.equal((await state()).typed,'cat ');
    await press(CLOCK_IDS.undo);
    assert.equal((await state()).typed,'');
    const report = await page.evaluate(() => quickClickExperiment.report());
    assert.equal(report.spin_penalty,0.5);
    assert.equal(report.layout,'spin');
    mock.failLane = 'spin-1';
    await page.keyboard.press('Space');
    await ready();
    assert.deepEqual(await active(),['catch','cats','Undo spelling']);
    assert.equal(await page.locator('#prediction-status').isVisible(),true);
    await press(CLOCK_IDS.undo);
    assert.equal(await page.locator('#prediction-status').isVisible(),false);

    // Legacy returns both lists on the same request for the original spelling.
    const lengths = [];
    await page.route('https://api.imagineville.org/character/**', r => r.fulfill({
        json:{results:[..."abcdefghijklmnopqrstuvwxyz'"].map(text => ({text,logProb:Math.log(1/27)}))}}));
    await page.route('https://api.imagineville.org/rec/distrib', r => {
        const n = r.request().postDataJSON().distribs.length;
        lengths.push(n);
        return r.fulfill({json:{prefix:[{text:'catch',logprob:-1}],best:[{text:['','a','at'][n],logprob:-2}]}});
    });
    await open('&api=legacy');
    assert.equal((await state()).spin.penalty,1);
    await page.keyboard.press('Space');
    for (let n=1; n<=2; n++) {
        await page.keyboard.press('Space');
        await ready();
    }
    assert.deepEqual(lengths.sort(),[0,1,1,2]);
    assert.deepEqual(await active(),['catch','a','at','Undo spelling']);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Spin search batches, supersession, clock placement, commit and Undo passed');
}
