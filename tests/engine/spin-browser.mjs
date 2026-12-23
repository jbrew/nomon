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
        const exact = [[],['a','i'],['at','in'],['cat','can'],['cats','cars']][request.input_events.length];
        return request.lane === 'spin-0' ? [exact[0], 'catch', exact[1], 'cats', 'car', 'coffee'] : exact;
    });
    const ready = () => page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
    const active = () => page.evaluate(() => [...testKeyboard.clockgrid.wordClocks.values()].map(c => c.text));
    const state = () => page.evaluate(() => testKeyboard.engine_snapshot);
    const dictionaryLoads = () => page.evaluate(() => performance.getEntriesByType('resource')
        .filter(r => r.name.includes('/hybrid-words.mjs')).length);
    const drawnLetters = () => page.evaluate(() => testKeyboard.clockgrid.clocks.map(c => c.angle));
    const checkRanks = async (visible = false) => {
        const {drawn, expected} = await page.evaluate(() => {
            const {keygrid, engine_snapshot: {cscores}} = testKeyboard;
            const letters = keygrid.target_layout.flat();
            const expected = letters.slice().sort((a, b) =>
                cscores[letters.indexOf(b)] - cscores[letters.indexOf(a)]).slice(0, 3);
            return {drawn: window.drawnRanks, expected};
        });
        assert.deepEqual(drawn, visible ? expected : []);
    };
    const press = async id => {
        await aimAt(page, id);
        await page.keyboard.press('Enter');
        await ready();
    };
    const open = async (query = '') => {
        await page.goto(origin + '/html/oneclick.html?layout=spin' + query);
        await page.evaluate(async () => {
            const mod = await import(document.getElementById('quickclick-module').src);
            clearInterval(mod.animationTimer);
            window.testKeyboard = mod.keyboard;
            testKeyboard.audio_checkbox.checked = false;
            // Record the actual numbers and their tiles on each grid repaint.
            const grid = testKeyboard.keygrid;
            const ctx = grid.keygrid_canvas.ctx;
            const draw = grid.draw_layout.bind(grid);
            const fill = ctx.fillText.bind(ctx);
            window.drawnRanks = [];
            grid.draw_layout = () => {
                window.drawnRanks = [];
                draw();
            };
            ctx.fillText = (text, x, y, ...args) => {
                const row = grid.y_positions.findIndex(([t,b]) => t < y && y < b);
                const col = grid.x_positions[row].findIndex(([l,r]) => l < x && x < r);
                window.drawnRanks[Number(text) - 1] = grid.target_layout[row][col];
                fill(text, x, y, ...args);
            };
        });
        await page.waitForFunction(() => testKeyboard.full_init);
    };
    // Old URLs must still search repeated spellings, even with a legacy zero multiplier.
    await open('&experiment=1&reference=cat&seed=17&letterSpeed=2&wordSpeed=5&spinCompletions=2&spinComplete=2&spinSearch=all&spinPenalty=0&letterRanks=1');
    assert.equal((await state()).letter_model, 'hybrid');
    assert.equal((await state()).letter_phase, 'shuffle');
    assert.equal((await state()).phase_seed, '17');
    const initial = (await state()).letters.phases;
    await page.keyboard.press('Enter');
    assert.equal(await page.locator('#instructions-overlay').isVisible(),true);
    await page.keyboard.press('Space');
    assert.equal((await state()).spin.search,'all');
    assert.deepEqual(await active(), ['the','a','i','is']);
    assert.equal(await page.evaluate(() => testKeyboard.settings),null);
    await checkRanks();
    mock.holdNext = true;
    await page.keyboard.press('Space');
    await page.waitForFunction(() => quickClickExperiment.report().requests.some(
        r => r.lane === 'spin-0' && r.clicks === 1));
    assert.equal((await state()).word_response_complete,false);
    const pending = await state();
    await checkRanks(true);
    assert.notDeepEqual(pending.letters.phases, initial);
    assert.deepEqual(await drawnLetters(), pending.letters.clocks.map(c => c.angle));
    await page.keyboard.press('Enter');
    assert.equal((await state()).typed,'');
    mock.release();
    await ready();
    assert.deepEqual((await state()).letters, pending.letters);
    assert.deepEqual(await drawnLetters(), pending.letters.clocks.map(c => c.angle));
    assert.deepEqual(await active(), ['catch','cats','a','i','Undo spelling']);
    await checkRanks(true);
    if (process.env.QC_SPIN_RANKS_SCREENSHOT) await page.screenshot({path:process.env.QC_SPIN_RANKS_SCREENSHOT});
    mock.holdNext = true;
    await page.keyboard.press('Space');
    await page.waitForFunction(() => quickClickExperiment.report().requests.some(
        r => r.lane === 'spin-1' && r.status === 'accepted'));
    await page.keyboard.press('Space');
    await ready();
    mock.release();
    await page.waitForFunction(() => quickClickExperiment.report().requests.some(r => r.status === 'superseded'));
    assert.deepEqual(requests.slice(-3).map(r => r.lane),['spin-0','spin-1','spin-2']);
    // A two-letter word is now one press into a second pass.
    assert.deepEqual(await active(), ['at','catch','a','cat','Undo spelling']);
    await checkRanks(true);
    assert.equal((await state()).literal_word,null);
    if (process.env.QC_SPIN_SCREENSHOT) await page.screenshot({path:process.env.QC_SPIN_SCREENSHOT});
    await press(3);
    await checkRanks();
    assert.equal((await state()).typed,'cat ');
    assert.deepEqual(await active(), ['the','a','i','is','Undo “cat”']);
    await page.keyboard.press('Space');
    await ready();
    await press(CLOCK_IDS.undo);
    await checkRanks();
    assert.equal((await state()).typed,'cat ');
    assert.deepEqual(await active(), ['the','a','i','is','Undo “cat”']);
    await press(CLOCK_IDS.undo);
    assert.equal((await state()).typed,'');
    assert.deepEqual(await active(), ['the','a','i','Restore “cat”']);
    if (process.env.QC_SPIN_RESTORE_SCREENSHOT) await page.screenshot({path:process.env.QC_SPIN_RESTORE_SCREENSHOT});
    await press(3);
    assert.equal((await state()).typed,'cat ');
    assert.deepEqual(await active(), ['the','a','i','is','Undo “cat”']);
    const report = await page.evaluate(() => quickClickExperiment.report());
    assert.equal(report.actions.at(-1).choice,'cat');
    assert.equal(report.actions.at(-1).enter_clocks[3].kind,'restore');
    await press(CLOCK_IDS.undo);
    assert.equal('spin_penalty' in report,false);
    assert.equal(report.spin_uniform_weight,0.01);
    assert.equal(report.uniform_weight,0.01);
    assert.equal(report.initial_word_speed_index,5);
    assert.equal(report.layout,'spin');
    assert.deepEqual([report.letter_model,report.letter_phase,report.phase_seed],['hybrid','shuffle','17']);
    mock.failLane = 'spin-0';
    await page.keyboard.press('Space');
    await ready();
    assert.deepEqual(await active(),['Undo spelling']);
    assert.equal(await page.locator('#prediction-status').isVisible(),true);
    await press(CLOCK_IDS.undo);
    assert.equal(await page.locator('#prediction-status').isVisible(),false);

    await open('&experiment=1&reference=cat&phaseSeed=17&seed=other&spinCompletions=3&spinSearch=twice&spinUniformWeight=0');
    assert.deepEqual((await state()).letters.phases, initial);
    await page.keyboard.press('Space');
    assert.deepEqual(await active(),['the','a','i','is']);
    await page.keyboard.press('Space');
    await ready();
    assert.deepEqual(await active(),['catch','cats','car','a','Undo spelling']);
    const custom = await page.evaluate(() => quickClickExperiment.report());
    assert.equal(custom.spin_uniform_weight,0);
    assert.equal(custom.uniform_weight,0);
    assert.deepEqual([custom.spin_completions, custom.spin_complete, custom.spin_search],[3,1,'twice']);
    assert.deepEqual([custom.initial_speed_index, custom.initial_word_speed_index],[2,3]);
    for (let n=2; n<=3; n++) {
        await page.keyboard.press('Space');
        await ready();
    }
    assert.deepEqual(requests.slice(-2).map(r => r.lane),['spin-0','spin-2']);
    assert.equal((await state()).spin.search,'twice');

    await open();
    assert.equal(await dictionaryLoads(),1);
    assert.equal((await state()).letter_model,'hybrid');
    assert.equal((await state()).letter_phase,'shuffle');
    assert.match((await state()).phase_seed,/^\d+$/);
    await page.keyboard.press('Space');
    assert.deepEqual(await active(),['the','a','i','is']);
    await page.keyboard.press('Space');
    await ready();
    assert.deepEqual(await active(),['catch','cats','car','coffee','a','Undo spelling']);
    await checkRanks();
    assert.deepEqual(await page.evaluate(() => [testKeyboard.rotate_index, testKeyboard.word_rotate_index]),[2,3]);
    assert.deepEqual((await state()).spin,{revision:2, completions:4, complete:1, search:'top2-half', uniform_weight:0.01});
    if (process.env.QC_SPIN_SCREENSHOT) await page.screenshot({path:process.env.QC_SPIN_SCREENSHOT});
    await aimAt(page,4);
    mock.holdNext = true;
    await page.keyboard.press('Enter');
    const committed = await state();
    assert.equal(committed.typed,'a ');
    assert.equal(committed.word_response_complete,false);
    assert.deepEqual(await drawnLetters(), committed.letters.clocks.map(c => c.angle));
    await page.waitForFunction(() => testKeyboard.clockgrid.stale);
    assert.deepEqual(await drawnLetters(), committed.letters.clocks.map(c => c.angle));
    mock.release();
    await ready();
    assert.deepEqual((await state()).letters, committed.letters);
    await press(CLOCK_IDS.undo);
    assert.deepEqual(await active(),['the','Restore “a”','i','is']);
    await press(1);
    assert.equal((await state()).typed,'a ');

    await open('&experiment=1&reference=cat&letterModel=hybrid&phaseSeed=17&letterRanks=1');
    assert.equal(await dictionaryLoads(),1);
    assert.equal((await state()).letter_model,'hybrid');
    assert.deepEqual((await state()).letters.phases, initial);
    assert.equal((await state()).letter_phase,'shuffle');
    await page.keyboard.press('Space');
    const baseline = (await state()).cscores;
    mock.holdNext = true;
    await page.keyboard.press('Space');
    await page.waitForFunction(() => quickClickExperiment.report().requests.some(r => r.clicks === 1));
    const hybridPress = await state();
    assert.equal(hybridPress.word_response_complete,false);
    assert.notDeepEqual(hybridPress.cscores,baseline);
    await checkRanks(true);
    mock.release();
    await ready();
    assert.deepEqual((await state()).letters,hybridPress.letters);
    await press(CLOCK_IDS.undo);
    assert.deepEqual((await state()).cscores,baseline);
    await checkRanks();
    assert.equal(await page.evaluate(() => quickClickExperiment.report().letter_model),'hybrid');

    await open('&switches=1&letterPhase=shuffle&phaseSeed=17&letterRanks=1');
    assert.deepEqual((await state()).letters.phases, initial);
    await page.keyboard.press('Space');
    await page.keyboard.press('Space');
    await ready();
    assert.equal((await state()).observations.length,1);
    await checkRanks(true);
    await page.setViewportSize({width:600,height:820});
    await page.evaluate(() => testKeyboard.displayWindowSize());
    await checkRanks(true);
    await page.setViewportSize({width:1280,height:820});
    assert.equal((await state()).letter_phase,'shuffle');
    assert.equal((await state()).letter_model,'hybrid');

    await open('&letterModel=trigram&phaseSeed=17&uniformWeight=0&spinUniformWeight=0.2');
    assert.equal((await state()).uniform_weight,0);
    assert.equal((await state()).spin.uniform_weight,0);
    assert.equal((await state()).letter_model,'trigram');
    assert.equal(await dictionaryLoads(),0);
    assert.equal((await state()).letter_phase,'shuffle');

    await open('&letterModel=bad&phaseSeed=17&spinUniformWeight=2');
    assert.equal((await state()).spin.uniform_weight,0.01);
    assert.equal((await state()).letter_model,'hybrid');
    assert.deepEqual((await state()).letters.phases,initial);
    await open('&phaseSeed=17&uniformWeight=');
    assert.equal((await state()).uniform_weight,0.01);

    // Legacy returns both lists on the same request for the original spelling.
    const lengths = [];
    await page.route('https://api.imagineville.org/rec/distrib', r => {
        const n = r.request().postDataJSON().distribs.length;
        lengths.push(n);
        return r.fulfill({json:{prefix:[{text:'catch',logprob:-1}],best:[{text:['','a','at'][n],logprob:-2}]}});
    });
    await open('&api=legacy&spinSearch=bad&spinCompletions=5&spinComplete=0&letterPhase=blend&letterModel=bigram&letterRanks=1');
    assert.equal((await state()).letter_phase,'blend');
    assert.equal((await state()).letter_model,'bigram');
    assert.equal(await dictionaryLoads(),0);
    assert.equal((await state()).phase_seed,undefined);
    assert.deepEqual((await state()).spin,{revision:1, completions:4, complete:1, search:'top2-half', uniform_weight:0.01});
    await page.keyboard.press('Space');
    for (let n=1; n<=2; n++) {
        await page.keyboard.press('Space');
        await ready();
    }
    assert.deepEqual(lengths.sort(),[0,1,1,2]);
    await checkRanks(true);
    assert.deepEqual(await active(),['catch','a','Undo spelling']);
    assert.deepEqual(errors,[]);
    await page.close();
    console.log('Spin search batches, supersession, clock placement, commit and Undo passed');
}
