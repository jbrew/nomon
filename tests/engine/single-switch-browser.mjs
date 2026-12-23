import assert from 'node:assert/strict';

// Real keyboard and switch events. Advance both sets of clock hands in lockstep
// with a controlled clock so timing and selections are deterministic.
export async function checkSingleSwitch(browser, origin, mockTextSlinger, aimAt) {
    const page = await browser.newPage({viewport: {width:1440, height:900}});
    const errors = [];
    page.setDefaultTimeout(6000);
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://code.jquery.com/**', route => route.fulfill({body:'', contentType:'text/javascript'}));
    await page.route('https://fonts.googleapis.com/**', route => route.fulfill({body:'', contentType:'text/css'}));
    let predictions = ['can','call','check','explain','change','email','i'];
    const socket = await mockTextSlinger(page, 'subword', [], () => predictions);
    const status = page.locator('#switch-focus');
    const space = () => page.keyboard.press('Space');
    const ready = () => page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
    const checkUndo = async expected => {
        const actual = await page.evaluate(() => {
            const {clockgrid,wordgrid,valid_word_indices} = testKeyboard;
            const clock = clockgrid.get_clock_for_word_logical_index(85,wordgrid);
            return [valid_word_indices.includes(85), !!clock && !clock.filler];
        });
        assert.deepEqual(actual,[expected,expected]);
    };
    const checkSettings = async expected => {
        const actual = await page.evaluate(() => {
            const {clockgrid,wordgrid,valid_word_indices} = testKeyboard;
            const clock = clockgrid.get_clock_for_word_logical_index(86,wordgrid);
            return [valid_word_indices.includes(86),
                !clock || clock.filler ? 'hidden' : clock.inactive ? 'grey' : 'active'];
        });
        assert.deepEqual(actual,[expected !== 'hidden',expected]);
    };
    const chooseSetting = async (choice, step=0) => {
        await page.evaluate(({choice,step}) => {
            const s = testKeyboard.settings;
            const i = s.options.findIndex(o => choice==='done' ? o.clock===s.done_clock :
                o.entry?.def.id===choice && o.clock===o.entry.clocks[step]);
            if (i<0) throw Error('Missing Settings option ' + choice);
            s.t0=performance.now()/1000 + s.period*i/s.options.length - 0.05;
        },{choice,step});
        await space();
    };
    const openKeyboard = async url => {
        await page.goto(url);
        await page.evaluate(async () => {
            const mod = await import(document.getElementById('quickclick-module').src);
            clearInterval(mod.animationTimer);
            window.testKeyboard = mod.keyboard;
            testKeyboard.audio_checkbox.checked = false;
        });
        await page.waitForFunction(() => testKeyboard.full_init);
    };
    const frames = n => page.evaluate(n => {
        let t = testKeyboard.now();
        testKeyboard.now = () => t;
        for (let i=0; i<n; i++) {
            t += 0.04;
            testKeyboard.animate();
        }
    }, n);
    const select = async id => {
        await aimAt(page,id);
        assert.equal(await status.getAttribute('data-group'), 'words');
        await space();
        await ready();
        assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.last_selection.id), id);
        await checkGroup(id < 85 ? 'words' : 'letters');
        assert.equal(await page.evaluate(() => testKeyboard.focus.frames),0);
    };
    const checkGroup = async group => {
        const result = await page.evaluate(() => {
            const {clockgrid,wordgrid,engine_snapshot:s} = testKeyboard;
            const letters = s.letters.clocks.map(c => clockgrid.clocks[clockgrid.get_letter_clock_index(c.id)]);
            const words = s.valid_word_indices.map(id => clockgrid.get_clock_for_word_logical_index(id,wordgrid));
            return [letters.every(c => c.inactive), words.every(c => c.inactive),
                letters.every(c => !c.inactive), words.length > 0 && words.every(c => !c.inactive)];
        });
        assert.deepEqual(result,group==='letters'?[false,true,true,false]:[true,false,false,true]);
        assert.equal(await status.getAttribute('data-group'),group);
    };
    // Noon marks switch instantly. Sample them independently of moving dots and hands.
    const noonColours = () => page.evaluate(() => {
        const {clockgrid,wordgrid,engine_snapshot:s} = testKeyboard;
        const colour = ({x_pos, y_pos, radius, face_canvas}) => {
            const offset = location.search.includes('clock=hands') ? 0.5 : 1;
            const [r,g,b] = face_canvas.ctx.getImageData(x_pos, y_pos - radius * offset, 1, 1).data;
            return Math.max(r,g,b) - Math.min(r,g,b);
        };
        return [colour(clockgrid.clocks[clockgrid.get_letter_clock_index(0)]),
            colour(clockgrid.get_clock_for_word_logical_index(s.valid_word_indices[0],wordgrid)),
            colour(clockgrid.get_clock_for_word_logical_index(s.valid_word_indices[1],wordgrid))];
    });
    const screenshot = async name => {
        if (!process.env.QUICKCLICK_SWITCH_SCREENSHOTS) return;
        await page.evaluate(() => document.getAnimations().forEach(a=>a.finish()));
        await page.screenshot({path:process.env.QUICKCLICK_SWITCH_SCREENSHOTS + '/' + name + '.png'});
    };
    const movingColours = () => page.evaluate(() => {
        const {clockgrid,wordgrid,engine_snapshot:s} = testKeyboard;
        const colour = ({x_pos,y_pos,radius,angle,hand_canvas}) => {
            const r = location.search.includes('clock=hands') ? radius * 0.4 : radius;
            const pixel = hand_canvas.ctx.getImageData(x_pos+r*Math.cos(angle), y_pos+r*Math.sin(angle),1,1);
            return [...pixel.data.slice(0,3)];
        };
        return [colour(clockgrid.clocks[clockgrid.get_letter_clock_index(0)]),
            colour(clockgrid.get_clock_for_word_logical_index(s.valid_word_indices[0],wordgrid)),
            colour(clockgrid.get_clock_for_word_logical_index(s.valid_word_indices[1],wordgrid))];
    });
    const checkBlend = (from, to, sample, fraction) => {
        for (const [i,rgb] of sample.entries()) {
            assert.notDeepEqual(from[i],to[i]);
            for (const [channel,value] of rgb.entries()) {
                const expected = from[i][channel]*(1-fraction) + to[i][channel]*fraction;
                assert.ok(Math.abs(value-expected)<4,`Clock ${i} channel ${channel}: ${value} vs ${expected}`);
            }
        }
    };
    const turn = 91, windowFrames = 137, beforeFade = 114;
    for (const [layout,query] of [['inline','&words=1'],['inline2','&words=2&clock=hands'],['top','&layout=top'],
            ['top5','&layout=top5&theme=bloom-dark'],['top6','&layout=top6'],['likely','&layout=likely']]) {
        console.log('Single switch',layout);
        const trial = layout==='top6' ? '&experiment=1&reference=can' : '';
        await openKeyboard(origin + '/html/oneclick.html?switches=1&phaseSeed=23&uniformWeight=0.01' + query + trial);
        assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.uniform_weight),0.01);
        assert.deepEqual(await page.evaluate(() => {
            const {letter_model,letter_phase,phase_seed} = testKeyboard.engine_snapshot;
            return [letter_model,letter_phase,phase_seed];
        }),['hybrid','shuffle','23']);
        if (layout === 'likely') {
            assert.deepEqual(await page.evaluate(() => testKeyboard.valid_word_indices),[0,1,2]);
        }
        await checkUndo(false);
        await page.keyboard.press('Enter');
        assert.ok(await page.locator('#instructions-overlay').isVisible());
        assert.equal(await status.getAttribute('role'),'status');
        assert.equal(await status.evaluate(el=>getComputedStyle(el).clipPath),'inset(50%)');
        // Only the normal row spacing should separate the predictions, keys and footer.
        const gaps = await page.evaluate(() => {
            const {keygrid, keygrid_canvas} = testKeyboard;
            const rows = keygrid.y_positions;
            return [rows[0][0] - keygrid.predictionHeight, rows[1][0] - rows[0][1],
                keygrid_canvas.screen_height - rows.at(-1)[1]];
        });
        assert.ok(gaps.every(gap=>Math.abs(gap-gaps[1])<0.01));
        await frames(windowFrames + 1);
        assert.equal(await page.evaluate(() => testKeyboard.focus.frames),0);
        await space();
        await frames(1);
        await checkGroup('letters');
        const angles = () => page.evaluate(() => {
            const {clockgrid,wordgrid,engine_snapshot:s} = testKeyboard;
            return [clockgrid.clocks[clockgrid.get_letter_clock_index(0)].angle,
                ...s.valid_word_indices.map(id => clockgrid.get_clock_for_word_logical_index(id,wordgrid).angle)];
        });
        const before = await angles();
        const full = await noonColours();
        assert.ok(full[0] > 150 && full[1] < 10 && full[2] < 10);
        const letterColours = await movingColours();
        await frames(beforeFade - 1);
        assert.deepEqual(await movingColours(),letterColours);
        assert.deepEqual(await noonColours(),full);
        await frames(12); // 11 frames left in the 22.75-frame crossfade.
        const midway = await movingColours();
        assert.deepEqual(await noonColours(),full);
        if (layout === 'likely') await screenshot('likely-crossfade');
        await frames(10);
        const last = await movingColours();
        assert.deepEqual(await noonColours(),full);
        assert.ok((await angles()).every((angle,i)=>angle!==before[i]));
        await checkGroup('letters');
        await frames(1);
        await checkGroup('words');
        assert.doesNotMatch(await status.innerText(),/Undo/);
        const wordsFull = await noonColours();
        assert.ok(wordsFull[0] < 10 && wordsFull[1] > 150 && wordsFull[2] > 150);
        const wordColours = await movingColours();
        checkBlend(letterColours,wordColours,midway,1-11/(turn/4));
        checkBlend(letterColours,wordColours,last,1-1/(turn/4));
        await page.keyboard.press('Enter');
        assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.last_selection),null);
        const during = await angles();
        const firstWords = await page.evaluate(() => testKeyboard.engine_snapshot.words);
        await frames(10);
        assert.ok((await angles()).every((angle,i)=>angle!==during[i]));
        await frames(beforeFade - 10);
        await checkSettings('hidden');
        assert.deepEqual(await noonColours(),wordsFull);
        assert.deepEqual(await movingColours(),wordColours);
        await frames(windowFrames - beforeFade - 1);
        await checkSettings('hidden');
        const phases = await page.evaluate(() => testKeyboard.engine_snapshot.words.phases);
        assert.deepEqual(phases,firstWords.phases.map(p => (p+windowFrames-1)%turn));
        assert.deepEqual(await noonColours(),wordsFull);
        checkBlend(wordColours,letterColours,await movingColours(),1-1/(turn/4));
        await frames(1);
        await checkGroup('letters');
        await checkSettings('grey');
        await checkUndo(false);
        assert.deepEqual(await noonColours(),full);
        // A press on the final letter frame still selects a letter.
        await frames(windowFrames - 1);
        await page.keyboard.down('Space');
        await page.keyboard.down('Space');
        await page.keyboard.up('Space');
        assert.equal((await noonColours())[0],full[0]);
        await ready();
        await checkSettings('hidden');
        assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.observations.length),1);
        await frames(turn);
        await checkGroup('letters');
        await screenshot(layout+'-letters');
        await frames(windowFrames - turn - 1);
        await checkGroup('letters');
        if (layout === 'likely') await screenshot('likely-fading-letters');
        await frames(1);
        await checkGroup('words');
        await screenshot(layout+'-words');
        if (layout==='likely') {
            await page.setViewportSize({width:900,height:850});
            await page.waitForFunction(() => testKeyboard.keygrid_canvas.window_width===900);
            await checkGroup('words');
            await screenshot('likely-narrow');
        }
        const literal = await page.evaluate(() => testKeyboard.engine_snapshot.literal_word.text);
        await checkUndo(true);
        assert.match(await status.innerText(),/Undo/);
        await select(84);
        await checkUndo(true);
        assert.equal(await page.evaluate(() => testKeyboard.typed),literal+' ');
        // The new word menu is immediately selectable after a literal commit.
        await select(85);
        await checkUndo(false);
        assert.equal(await page.evaluate(() => testKeyboard.typed),'');
        const restore = await page.evaluate(() => {
            const {engine_snapshot:s,clockgrid} = testKeyboard;
            const clock = clockgrid.get_clock_for_word_logical_index(s.restore_id);
            // Check the label sent to the canvas, including the space after Restore or ↶.
            const ctx = clock.face_canvas.ctx;
            const fill = ctx.fillText;
            const labels = [];
            ctx.fillText = text => labels.push(text);
            try { clock.draw_face(); } finally { ctx.fillText = fill; }
            return {id:s.restore_id, text:labels[0]};
        });
        assert.equal(restore.text,layout.startsWith('inline') ? '↶ '+literal : 'Restore “'+literal+'”');
        await frames(windowFrames);
        await select(restore.id);
        await checkUndo(true);
        assert.equal(await page.evaluate(() => testKeyboard.typed),literal+' ');
        assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.restore_id),undefined);
        if (trial) {
            const report = await page.evaluate(() => quickClickExperiment.report());
            const action = report.actions.at(-1);
            assert.equal(action.choice,literal);
            assert.equal(action.enter_clocks.find(c=>c.id===action.clock_id).kind,'restore');
            assert.equal(report.switches,1);
            assert.equal(report.uniform_weight,0.01);
            assert.equal(report.rotations,1.5);
            assert.deepEqual(report.actions.map(a=>a.focus),['letters','words','words','words']);
            assert.ok(report.actions.every(a=>a.physical_key==='space'));
        }
        if (!['inline','likely'].includes(layout)) continue;
        const word = await page.evaluate(() => testKeyboard.engine_snapshot.valid_word_indices[0]);
        // Commit again without waiting for a letter window. While the menu is
        // in flight, neither group has an active target or accepts Space.
        socket.holdNext = true;
        await aimAt(page,word);
        await space();
        await frames(windowFrames + 1);
        assert.match(await status.innerText(),/Waiting for predictions/);
        assert.ok((await noonColours()).every(value=>value<10));
        await space();
        assert.equal(await page.evaluate(()=>testKeyboard.typed),literal+' can ');
        assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.observations.length),0);
        assert.equal(await page.evaluate(()=>testKeyboard.focus.frames),0);
        assert.ok(socket.release);
        socket.release();
        await ready();
        await checkGroup('words');
        await checkSettings('hidden');
        await frames(windowFrames - 1);
        await checkGroup('words');
        await frames(1);
        await checkGroup('letters');
        await checkSettings('grey');
        // Hold a refresh past the letter window. Give words a full window once ready.
        socket.holdNext = true;
        await space();
        await frames(270); // Over ten seconds, with no selectable words yet.
        await checkGroup('letters');
        await checkSettings('hidden');
        assert.equal(await page.evaluate(()=>testKeyboard.focus.waiting),true);
        assert.ok(socket.release);
        socket.release();
        await ready();
        await frames(1);
        await checkGroup('words');
        await frames(windowFrames - 1);
        await checkSettings('hidden');
        await frames(1);
        await checkGroup('letters');
        await checkSettings('grey');
        await frames(windowFrames);
        await checkGroup('words');
        await checkSettings('active');
        assert.match(await status.innerText(),/Settings/);
        // Skipping more windows keeps the same menu until the next press.
        const revision = await page.evaluate(() => testKeyboard.engine_snapshot.layout_revision);
        await frames(2 * windowFrames);
        await checkSettings('active');
        assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.layout_revision),revision);
        await select(86);
        await checkSettings('hidden');
        assert.ok(await page.locator('.ts-panel').isVisible());
        await page.keyboard.press('Enter');
        assert.ok(await page.locator('.ts-panel').isVisible());
        await frames(100);
        assert.equal(await page.evaluate(()=>testKeyboard.focus.frames),0);
        await page.setViewportSize({width:1440,height:900});
        await page.waitForFunction(() => testKeyboard.keygrid_canvas.window_width===1440);
        await screenshot(layout+'-settings');
        await chooseSetting('sound');
        await chooseSetting('done');
        assert.equal(await page.evaluate(() => testKeyboard.audio_checkbox.checked),true);
        assert.ok(await page.locator('.ts-panel').isHidden());
        assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.observations.length),1);
        await checkGroup('letters');
        await frames(windowFrames - 1);
        await checkGroup('letters');
        await frames(1);
        await checkGroup('words');
        await checkSettings('hidden');
        await select(85);
        assert.equal(await page.evaluate(() => testKeyboard.engine_snapshot.observations.length),0);
    }
    // A speed change affects only the letter clocks. Half-turns are rounded
    // to the next visible frame of the group that is currently selectable.
    await openKeyboard(origin + '/html/oneclick.html?switches=1&rotations=.5&layout=likely&words=3');
    await space();
    await page.evaluate(() => testKeyboard.change_speed(20));
    await frames(10);
    await checkGroup('letters');
    await frames(1);
    await checkGroup('words');
    await frames(45);
    await checkGroup('words');
    await checkSettings('hidden');
    await frames(1);
    await checkGroup('letters');
    await checkSettings('grey');
    // A press on the first frame after the switch selects a word clock.
    await frames(11);
    await checkSettings('active');
    await space();
    await ready();
    await checkSettings('hidden');
    const selection = await page.evaluate(() => testKeyboard.engine_snapshot.last_selection);
    assert.ok(selection);
    await checkGroup(selection.id < 85 ? 'words' : 'letters');
    const timing = () => page.evaluate(() => testKeyboard.switch_timing());
    const periods = () => page.evaluate(() => [testKeyboard.engine_snapshot.letters.period,
        testKeyboard.engine_snapshot.words.period]);
    await openKeyboard(origin + '/html/oneclick.html?switches=1&layout=likely&words=6&letterSpeed=5&wordSpeed=10' +
        '&letterRotations=1.5&wordRotations=1&experiment=1&reference=can');
    await space();
    assert.deepEqual(await periods(), [3.64,2.24]);
    const start = await page.evaluate(() => testKeyboard.engine_snapshot);
    await frames(136);
    await checkGroup('letters');
    await frames(1);
    await checkGroup('words');
    await frames(55);
    await checkGroup('words');
    const beforeOffer = await page.evaluate(() => testKeyboard.engine_snapshot);
    for (const group of ['words','letters']) {
        assert.deepEqual(beforeOffer[group].phases,start[group].phases.map(p=>(p+192)%start[group].num_divs_time));
    }
    await frames(1);
    await checkGroup('letters');
    await checkSettings('grey');
    await frames(137);
    await checkSettings('active');
    await select(0);
    await checkSettings('hidden');
    const record = await page.evaluate(()=>quickClickExperiment.report());
    assert.equal(record.initial_word_speed_index,10);
    assert.equal(record.rotations,null);
    assert.deepEqual([record.actions[0].enter_period_s,record.actions[0].letter_rotations,
        record.actions[0].word_rotations],[2.24,1.5,1]);
    await page.getByRole('button',{name:'Increase letter speed'}).click();
    assert.deepEqual(await periods(),[3.32,2.24]);
    await page.getByRole('button',{name:'Decrease word speed'}).click();
    assert.deepEqual(await periods(),[3.32,2.44]);
    const saved = await timing();
    const timingOptions = ['letterSpeed','wordSpeed','letterRotations','wordRotations'];
    await page.evaluate(() => testKeyboard.settings.show());
    for (const option of timingOptions) await chooseSetting(option,1);
    await page.evaluate(() => { testKeyboard.settings.last_press -= 21; });
    await page.waitForFunction(() => !testKeyboard.settings.open);
    assert.deepEqual(await timing(),saved);
    assert.deepEqual(await periods(),[3.32,2.44]);
    await page.evaluate(() => testKeyboard.settings.show());
    for (const option of timingOptions) await chooseSetting(option,1);
    await screenshot('timing-adjustments');
    await chooseSetting('done');
    const changed = {letterSpeed:7, wordSpeed:10, letterRotations:1.75, wordRotations:1.25};
    assert.deepEqual(await timing(),changed);
    await openKeyboard(page.url());
    assert.deepEqual(await timing(),changed);
    assert.deepEqual(await periods(),[3,2.24]);

    // Both controls are present even when the URL specifies neither speeds nor switch count.
    for (const query of ['', '?switches=2&layout=likely', '?switches=1&layout=likely']) {
        await openKeyboard(origin + '/html/oneclick.html' + query);
        await space();
        assert.deepEqual(await periods(),[3.64,3.64]);
        for (const group of ['letter','word']) {
            assert(await page.getByRole('button',{name:'Increase '+group+' speed'}).isVisible());
            assert(await page.getByRole('button',{name:'Decrease '+group+' speed'}).isVisible());
        }
    }
    // The fixed-three experiment uses the ordinary Space and Enter keys at different speeds.
    await openKeyboard(origin + '/html/oneclick.html?layout=likely&words=3&switches=2&letterSpeed=2&wordSpeed=5' +
        '&experiment=1&reference=can');
    await space();
    assert.deepEqual(await timing(),{letterSpeed:2,wordSpeed:5});
    assert.deepEqual(await periods(),[4.92,3.64]);
    assert.equal(await page.evaluate(()=>testKeyboard.focus),null);
    assert.equal(await status.isHidden(),true);
    await space();
    await ready();
    assert.equal(await page.evaluate(()=>testKeyboard.engine_snapshot.observations.length),1);
    await aimAt(page,0);
    await page.keyboard.press('Enter');
    await ready();
    const two = await page.evaluate(()=>quickClickExperiment.report());
    assert.deepEqual([two.switches,two.initial_speed_index,two.initial_word_speed_index],[2,2,5]);
    assert.deepEqual(two.actions.map(a=>[a.key,a.speed_index,a.word_speed_index,a.enter_period_s]),
        [['space',2,5,3.64],['enter',2,5,3.64]]);
    assert.equal(two.rotations,undefined);
    assert(!two.actions.some(a=>a.focus || a.letter_rotations || a.word_rotations));
    await page.getByRole('button',{name:'Increase letter speed'}).click();
    assert.deepEqual(await periods(),[4.48,3.64]);
    await page.getByRole('button',{name:'Increase word speed'}).click();
    assert.deepEqual(await periods(),[4.48,3.32]);
    const beforeCancel = page.url();
    await page.evaluate(()=>testKeyboard.settings.show());
    assert.equal(await page.locator('.ts-card').filter({hasText:'rotations'}).count(),0);
    await chooseSetting('wordSpeed',1);
    await chooseSetting('letterSpeed',1);
    assert.deepEqual(await timing(),{letterSpeed:4,wordSpeed:7});
    await page.evaluate(()=>testKeyboard.settings.close(false));
    assert.deepEqual(await periods(),[4.48,3.32]);
    assert.equal(page.url(),beforeCancel);
    await page.evaluate(()=>testKeyboard.settings.show());
    await chooseSetting('wordSpeed');
    await page.keyboard.press('Enter');
    assert.equal(await page.evaluate(()=>testKeyboard.settings.open),false);
    assert.equal(new URL(page.url()).searchParams.has('rotations'),false);
    await openKeyboard(page.url());
    assert.deepEqual(await periods(),[4.48,3.64]);
    await openKeyboard(origin + '/html/oneclick.html?layout=top6&wordSpeed=10');
    assert.deepEqual(await periods(),[3.64,2.24]);
    assert.equal(await page.evaluate(()=>testKeyboard.focus),null);
    await openKeyboard(origin + '/html/oneclick.html?theme=classic&letterSpeed=2');
    assert.deepEqual(await periods(),[4.92,3.64]);
    assert.equal(await page.locator('#word_speed_slider').isVisible(),true);
    // A blank menu cannot take focus. Settings remains usable without Undo.
    predictions = [];
    await openKeyboard(origin + '/html/oneclick.html?switches=1&layout=likely');
    await space();
    await frames(windowFrames + 1);
    await checkGroup('letters');
    await checkUndo(false);
    assert.deepEqual(await page.evaluate(() => testKeyboard.valid_word_indices),[]);
    await frames(120);
    await checkSettings('grey');
    await frames(windowFrames);
    await checkSettings('active');
    assert.equal(await status.innerText(),'Space selects Settings');
    await select(86);
    assert.ok(await page.locator('.ts-panel').isVisible());
    assert.deepEqual(errors,[]);
    await page.close();
}
