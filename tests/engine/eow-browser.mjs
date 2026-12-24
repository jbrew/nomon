import assert from 'node:assert/strict';

export async function checkEow(browser, origin, mockTextSlinger, aimAt) {
    const page = await browser.newPage({viewport:{width:1280, height:820}});
    page.setDefaultTimeout(10000);
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('https://**/*', r => r.abort());
    const mock = await mockTextSlinger(page, 'subword', requests, request => {
        const n = request.input_events.length;
        if (!n) return ['the','a','i','is','you','that','to','which'];
        if (n === 3) return request.lane === 'eow-complete' ? ['the'] : ['the','that','then'];
        if (request.lane === 'eow-complete') return n === 1 ? ['a','b','c','d','e'] : ['we','be','my','he'];
        return n === 1 ? ['and','a','at','apple','x','y','z'] : ['there','this','than','as','in','of'];
    });
    const open = async (switches, theme = 'bloom', phase = '', wordPhase = '', extra = '') => {
        await page.goto(origin + '/html/oneclick.html?layout=eow&letterSpeed=2&wordSpeed=5&experiment=1&reference=the&switches='+switches+'&theme='+theme+'&letterPhase='+phase+'&wordPhase='+wordPhase+extra);
        await page.evaluate(async () => {
            const mod = await import(document.getElementById('quickclick-module').src);
            clearInterval(mod.animationTimer);
            window.testKeyboard = mod.keyboard;
            testKeyboard.audio_checkbox.checked = false;
        });
        await page.waitForFunction(() => testKeyboard.full_init);
        await page.keyboard.press('Space');
    };
    const ready = () => page.waitForFunction(() => testKeyboard.engine_snapshot.word_response_complete);
    const state = () => page.evaluate(() => testKeyboard.engine_snapshot);
    const periods = () => page.evaluate(() => {
        const {letters, words} = testKeyboard.engine_snapshot;
        return [letters.period, words.period];
    });
    const active = () => page.evaluate(() => [...testKeyboard.clockgrid.wordClocks.values()].map(c => c.text));
    const dotColours = () => page.evaluate(() => {
        const {clockgrid} = testKeyboard;
        const sample = ({x_pos,y_pos,radius,angle,hand_canvas}) => {
            const pixel = hand_canvas.ctx.getImageData(x_pos+radius*Math.cos(angle),y_pos+radius*Math.sin(angle),1,1);
            return [...pixel.data.slice(0,3)];
        };
        return [sample(clockgrid.clocks.find(Boolean)),sample(clockgrid.wordClocks.values().next().value)];
    });
    const blue = [0,86,255], green = [36,138,61], grey = [133,133,140];
    const checkHeadings = async (menu, expectedPreview = []) => {
        const {keys, gap, messageWidth, viewport, firstLetter, predictions, preview} = await page.evaluate(() => {
            const {clockface_canvas:{ctx}, keygrid, output_canvas:out, gaussian_plot:plot} = testKeyboard;
            const keys = {}, preview = [];
            const more = testKeyboard.clockgrid.wordClocks.get(86);
            const fill = ctx.fillText;
            ctx.fillText = function(text, x, y, ...args) {
                if (text === 'ENTER' || text === 'SPACE') keys[text] = {font:this.font, y};
                if (more && x > more.x_pos + more.radius && y > keygrid.groupHeaderHeight && y < keygrid.predictionHeight) {
                    preview.push({text,y});
                }
                fill.call(this, text, x, y, ...args);
            };
            try { testKeyboard.render_word_clocks(); } finally { ctx.fillText = fill; }
            const message = document.getElementById('output_textbox').getBoundingClientRect();
            const plotLeft = plot.box_x_offset * out.canvas.getBoundingClientRect().width / out.screen_width;
            return {keys, preview, gap:plotLeft - message.right, messageWidth:message.width, viewport:innerWidth,
                firstLetter:keygrid.y_positions[0][0], predictions:keygrid.predictionHeight};
        });
        assert.deepEqual(preview.sort((a,b)=>a.y-b.y).map(p=>p.text),expectedPreview);
        assert.ok(messageWidth > viewport * .7 && gap > 0 && gap < 15);
        assert.equal(keys.ENTER.font, keys.SPACE.font);
        assert.ok(keys.ENTER.y < keys.SPACE.y);
        if (!menu) assert.ok(keys.SPACE.y > predictions && keys.SPACE.y + keys.ENTER.y <= firstLetter);
        return keys.ENTER.font;
    };
    const image = async name => {
        if (!process.env.QC_EOW_SCREENSHOT) return;
        await page.evaluate(() => document.getAnimations().forEach(a => a.finish()));
        await page.screenshot({path:process.env.QC_EOW_SCREENSHOT + '-' + name + '.png'});
    };
    const word = async (id, key = 'Enter') => {
        await aimAt(page, id);
        await page.keyboard.press(key);
    };
    const aimAtSpace = async id => {
        await page.evaluate(id => {
            const {letters:g} = testKeyboard.engine_snapshot;
            if (!g.clocks[id]?.active) throw new Error('Inactive selection ' + id);
            const ticks = (Math.floor(g.num_divs_time/2) - g.phases[id] + g.num_divs_time) % g.num_divs_time;
            let time = testKeyboard.now();
            testKeyboard.now = () => time;
            for (let i=0; i<ticks; i++) {
                time += 0.04;
                testKeyboard.animate();
            }
            const current = testKeyboard.engine_snapshot.letters;
            time = current.latest_time + current.period/2 - current.phases[id]*current.period/current.num_divs_time;
        }, id);
    };
    const space = async id => {
        await aimAtSpace(id);
        await page.keyboard.press('Space');
    };
    await open(2);
    assert.deepEqual(await periods(), [4.92,3.64]);
    assert.deepEqual(await page.locator('.theme-speed > span:first-child').allTextContents(),
        ['Letter speed','Word & menu speed']);
    assert.deepEqual(await active(), ['the','a','i','More']);
    assert.equal((await state()).letters.clocks.find(c => c.phase === 0).label, 't');
    const mainFont = await checkHeadings(false, ['is','you','that','to']);
    assert.deepEqual(await dotColours(), [blue,green]);
    await image('start');
    if (process.env.QC_EOW_SCREENSHOT) {
        const cdp = await page.context().newCDPSession(page);
        for (const type of ['protanopia','deuteranopia','tritanopia','achromatopsia']) {
            await cdp.send('Emulation.setEmulatedVisionDeficiency',{type});
            await image(type);
        }
        await cdp.send('Emulation.setEmulatedVisionDeficiency',{type:'none'});
        await cdp.detach();
    }
    await word(86);
    assert.deepEqual(await periods(), [3.64,3.64]);
    assert.deepEqual(await active(), ['is','you','that','to']);
    assert.equal(await checkHeadings(true), mainFont);
    assert.deepEqual(await dotColours(), [blue,green]);
    assert.deepEqual((await state()).letters.clocks.filter(c => c.active).map(c => c.label), ['Go back','Settings']);
    await image('boundary');
    await space(1);
    assert.deepEqual(await periods(), [4.92,3.64]);
    assert.equal(requests.length, 1);
    mock.holdComplete = true;
    mock.holdNext = true;
    await space(19);
    const pending = await state();
    assert.equal(pending.letter_model,'hybrid');
    assert.match(pending.phase_seed,/^\d+$/);
    assert.equal(pending.word_response_complete,false);
    assert.equal(pending.phased_seq,pending.press_seq);
    assert.deepEqual(await page.evaluate(() => testKeyboard.clockgrid.clocks.map(c => c.angle)),
        pending.letters.clocks.map(c => c.angle));
    await page.evaluate(() => testKeyboard.animate());
    const beforeReply = (await state()).letters;
    assert.notDeepEqual(beforeReply.phases,pending.letters.phases);
    mock.release();
    await ready();
    assert.deepEqual(await active(), ['and','a','at','End of word']);
    assert.deepEqual((await state()).letters.phases,beforeReply.phases);
    assert.deepEqual(await page.evaluate(() => testKeyboard.clockgrid.clocks.map(c => c.angle)),
        beforeReply.clocks.map(c => c.angle));
    assert.deepEqual((await state()).cscores,pending.cscores);
    await image('typing');
    assert.equal(requests.length, 3);
    const [mixed, complete] = requests.slice(1);
    assert.equal(mixed.revision, complete.revision);
    assert.equal(mixed.session_id, complete.session_id);
    assert.notEqual(mixed.request_id, complete.request_id);
    assert.deepEqual(mixed.input_events, complete.input_events);
    assert.equal(complete.lane, 'eow-complete');
    const logged = await page.evaluate(() => quickClickExperiment.report().requests.slice(-2));
    assert.deepEqual(logged[0].word_config, mixed.word_config);
    assert.deepEqual(logged[1].word_config, complete.word_config);
    assert.deepEqual(logged.map(r => r.nbest), [200, 7]);
    await word(86);
    assert.equal((await state()).eow.view, 'waiting');
    await page.keyboard.press('Space');
    await page.waitForFunction(() => testKeyboard.engine_snapshot.eow.view === 'menu');
    assert.deepEqual(await periods(), [3.64,3.64]);
    const frozen = await active();
    assert.deepEqual(frozen, ['x','y','z','“t”']);
    mock.releaseComplete();
    await page.waitForFunction(() => quickClickExperiment.report().requests.at(-1).status === 'accepted');
    assert.deepEqual(await active(), frozen);
    assert.equal(requests.length, 3);
    await space(1);
    mock.holdComplete = true;
    await space(7);
    await ready();
    await word(86);
    assert.equal((await state()).eow.view, 'waiting');
    mock.releaseComplete();
    await page.waitForFunction(() => testKeyboard.engine_snapshot.eow.view === 'menu');
    assert.deepEqual(await active(), ['we','be','my','“th”']);
    assert.equal(await page.evaluate(() => testKeyboard.clockgrid.clocks[0].text), 'Clear spelling');
    await image('menu');
    await page.setViewportSize({width:820, height:740});
    await page.waitForFunction(() => testKeyboard.keygrid_canvas.window_width === 820);
    assert.deepEqual(await active(), ['we','be','my','“th”']);
    const narrowFont = await checkHeadings(true);
    await image('narrow');
    await space(2);
    assert.ok(await page.locator('.ts-panel').isVisible());
    assert.ok(await page.locator('.ts-panel').getByText('Word & menu speed', {exact:true}).isVisible());
    await image('settings');
    await page.keyboard.press('Enter');
    assert.equal(await checkHeadings(false), narrowFont);
    await image('narrow-typing');
    const saved = (await state()).observations;
    assert.equal(saved.length, 2);
    await word(86);
    await space(3);
    await ready();
    assert.equal((await state()).eow.repeat_length, 2);
    assert.deepEqual((await state()).cscores, saved[0]);
    mock.holdNext = true;
    mock.failComplete = true;
    await space(19);
    await page.waitForFunction(() => testKeyboard.engine_snapshot.eow.complete_ready);
    // The next letter must be ready to aim at while the mixed reply is held.
    const aiming = await state();
    assert.equal(aiming.word_response_complete, false);
    assert.deepEqual(aiming.cscores, saved[1]);
    assert.deepEqual(await page.evaluate(() => testKeyboard.clockgrid.clocks.map(c => c.angle)),
        aiming.letters.clocks.map(c => c.angle));
    await page.evaluate(() => testKeyboard.animate());
    const moving = (await state()).letters.phases;
    mock.release();
    await ready();
    assert.deepEqual((await state()).letters.phases, moving);
    // Both presses targeted 't' at noon. Both searches should already use
    // the sum of their log likelihoods, with no event for the old 'h' yet.
    const [repeatMixed, repeatComplete] = requests.slice(-2);
    assert.equal(repeatMixed.input_events.length, 1);
    assert.deepEqual(repeatMixed.input_events, repeatComplete.input_events);
    const tScore = request => request.input_events[0].alternatives.find(a => a.character === 't').log_likelihood;
    assert.ok(Math.abs(tScore(repeatMixed) - 2 * tScore(mixed)) < 1e-5);
    await image('repeat-prefix');
    await word(86);
    assert.deepEqual(await active(), frozen);
    await space(1);
    await space(7);
    await ready();
    await image('repeat');
    await space(0);
    await ready();
    await page.waitForFunction(() => testKeyboard.engine_snapshot.eow.complete_ready);
    const [longerMixed, longerComplete] = requests.slice(-2);
    assert.equal(longerMixed.input_events.length, 3);
    assert.deepEqual(longerMixed.input_events, longerComplete.input_events);
    assert.ok(Math.abs(tScore(longerMixed) - tScore(mixed)) < 1e-5);
    await image('repeat-longer');
    await word(86);
    assert.deepEqual(await active(), ['“tha”']);
    await word(84);
    await ready();
    assert.equal((await state()).typed, 'tha ');
    await checkHeadings(false, ['is','you','that','to']);
    await word(86);
    assert.equal(await page.evaluate(() => testKeyboard.clockgrid.clocks[0].text), 'Undo “tha”');
    await space(0);
    await ready();
    assert.equal((await state()).typed, '');
    const report = await page.evaluate(() => quickClickExperiment.report());
    assert.equal(report.layout, 'eow');
    assert.equal(report.uniform_weight,0);
    assert.equal(report.letter_model, 'hybrid');
    assert.equal(report.phase_seed, pending.phase_seed);
    const menus = report.actions.filter(a => a.menu_source);
    assert.equal(menus[0].menu_source, 'next-words');
    assert.equal(menus[0].menu_wait_ms, 0);
    assert.equal(menus[1].menu_source, 'timeout');
    assert.ok(menus[1].menu_wait_ms > 1900);
    assert.equal(menus[2].menu_source, 'complete');
    assert.ok(menus.some(a => a.menu_source === 'mixed-fallback'));
    assert.equal(report.actions.at(-1).choice, 'Undo');
    assert.equal(report.actions.at(-1).space_period_s, 3.64);
    assert.equal(report.actions.at(-1).space_clocks[0].label, 'Undo “tha”');
    assert.equal(report.actions.at(-1).letter_log_likelihoods, undefined);
    assert.equal(mock.connections, 1);
    assert.deepEqual(await active(),['the','a','Restore “tha”','More']);
    await checkHeadings(false,['i','is','you','that']);
    await word(86);
    assert.deepEqual(await active(),['i','is','you','that']);
    await space(1);
    assert.deepEqual(await active(),['the','a','Restore “tha”','More']);
    await word(2);
    await ready();
    assert.equal((await state()).typed,'tha ');
    await word(86);
    await space(0);
    await ready();

    // Keep a committed word, a pending spelling and a different top prediction.
    // Inspect the text on both sides of the cursor, including the grey preview.
    const message = () => page.evaluate(() => {
        const box = document.getElementById('output_textbox');
        const cursor = box.firstElementChild;
        return {committed: cursor.previousSibling?.textContent ?? '',
            preview: box.textContent.slice(box.textContent.indexOf('|') + 1)};
    });
    await word(1);
    await ready();
    for (const letter of 'tht') {
        await space(letter.charCodeAt(0) - 97);
        await ready();
    }
    await page.waitForFunction(() => testKeyboard.engine_snapshot.eow.complete_ready);
    const before = await state(), count = requests.length;
    assert.equal(before.literal_word.text, 'tht');
    assert.deepEqual(await message(), {committed:'a', preview:'the'});
    await word(86);
    assert.deepEqual(await active(), ['“tht”']);
    await image('literal-only');
    await space(1);
    const back = await state();
    assert.equal(back.last_selection.command, 'back');
    assert.equal(back.eow.view, 'typing');
    assert.deepEqual(await active(), ['the','that','then','End of word']);
    assert.deepEqual(await message(), {committed:'a', preview:'the'});
    assert.equal(requests.length, count);
    for (const key of ['observations','typed','typed_versions','delay_model','top_word','valid_word_indices']) {
        assert.deepEqual(back[key], before[key], key);
    }

    // Enter selects the lone literal even when the Space action is at noon.
    await word(86);
    await aimAtSpace(1);
    await page.keyboard.press('Enter');
    await ready();
    assert.equal((await state()).typed, 'a tht ');
    await word(86);
    await space(0);
    await ready();
    assert.equal((await state()).typed, 'a ');
    await word(0);
    await ready();
    assert.equal((await message()).committed, 'a the');
    await word(86);
    await image('undo-word');
    await space(0);
    await ready();
    assert.equal((await state()).typed, 'a ');
    assert.equal((await message()).committed, 'a');
    assert.equal((await active())[0], 'Restore “the”');

    await open(1);
    assert.deepEqual(await dotColours(), [blue,grey]);
    await image('single-typing');
    await page.evaluate(() => {
        const {letters} = testKeyboard.engine_snapshot;
        for (let i=0; i<Math.ceil(letters.num_divs_time*1.5); i++) testKeyboard.animate();
    });
    await word(86, 'Space');
    assert.equal((await state()).eow.view, 'menu');
    assert.equal(await page.evaluate(() => testKeyboard.focus.group), 'words');
    assert.deepEqual(await dotColours(), [grey,green]);
    await image('single-menu');
    await page.getByRole('button',{name:'Increase word & menu speed'}).click();
    const [actions, predictions] = await periods();
    assert.ok(predictions < 3.64);
    assert.equal(actions, predictions);
    assert.equal(new URL(page.url()).searchParams.get('wordSpeed'), '6');
    assert.equal(await page.evaluate(() => testKeyboard.focus.group), 'words');
    await word(0, 'Space');
    await ready();
    assert.deepEqual(await periods(), [4.92,predictions]);
    assert.equal((await state()).typed, 'is ');
    await open(2,'classic');
    assert.equal(await page.locator('label[for="word_speed_slider"]').innerText(), 'Word & menu speed');
    await open(2,'bloom-dark');
    assert.deepEqual(await dotColours(), [[64,156,255],[48,209,88]]);
    await image('dark');
    await open(2,'bloom','bonaker','','&letterModel=bigram');
    assert.equal((await state()).letter_model,'bigram');
    assert.equal((await state()).phase_seed,undefined);
    assert.equal((await state()).letters.clocks[19].phase, 85);
    await space(19);
    await ready();
    assert.equal((await state()).letters.clocks[13].phase, 80);
    assert.equal(await page.evaluate(() => quickClickExperiment.report().letter_phase), 'bonaker');
    assert.equal((await state()).words.phases[0], 0);
    await open(2,'bloom','bonaker','bonaker','&phaseSeed=47&uniformWeight=0.01');
    assert.equal((await state()).uniform_weight,0.01);
    assert.equal(await page.evaluate(() => quickClickExperiment.report().uniform_weight),0.01);
    assert.equal((await state()).phase_seed,'47');
    assert.equal((await state()).letters.clocks[19].phase, 85);
    assert.equal((await state()).words.phases[0], 22);
    await word(86);
    assert.equal((await state()).words.phases[0], 32);
    await space(1);
    await space(19);
    await ready();
    assert.equal((await state()).words.phases[0], 90);
    assert.equal(await page.evaluate(() => quickClickExperiment.report().word_phase), 'bonaker');
    await open(1,'bloom','bonaker','bonaker');
    assert.equal((await state()).letter_model,'hybrid');
    assert.equal((await state()).letters.clocks[19].phase, 0);
    assert.equal((await state()).words.phases[0], 0);
    assert.deepEqual(errors, []);
    await page.close();
    console.log('EOW menus, timeout, separate searches, second pass, Settings, Undo and single switch passed');
}
