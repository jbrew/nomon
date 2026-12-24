import assert from 'node:assert/strict';

// Use the real RCS page, keyboard events and TextSlinger transport. Advance
// scan steps explicitly so assertions do not depend on machine speed.
export async function checkRowColumn(browser, origin) {
    const page = await browser.newPage({viewport: {width: 1280, height: 860}});
    page.setDefaultTimeout(6000);
    const errors = [], requests = [];
    page.on('pageerror', e => errors.push(e.message));
    const initial = ['i', "i'm", 'and', 'it', 'we', 'the', 'you'];
    const completions = ['even', 'everything', 'everyone', 'every', 'enjoy'];
    let hold;
    const holdNext = () => new Promise(resolve => { hold = resolve; });
    await page.routeWebSocket('wss://textslinger.imagineville.org:8443/api/v1/ws', socket => {
        socket.send(JSON.stringify({version:1, type:'ready'}));
        socket.onMessage(message => {
            const req = JSON.parse(message);
            requests.push(req);
            // Oversized and short replies exercise the display limit and empty cells.
            const words = req.left_context === 'e' ? completions :
                req.left_context === 'everything ' ? ['is', 'else'] :
                req.left_context === 'everything is ' ? [] : initial;
            const reply = () => socket.send(JSON.stringify({request_id:req.request_id, revision:req.revision,
                status:'ok', data:{words:{predictions:words.map((word,i) =>
                    ({word, probability:{log_retained_joint_mass:-i-1}}))}}}));
            if (hold) { hold(reply); hold = null; }
            else reply();
        });
    });
    const ready = () => page.waitForFunction(() => rcs.fetched_words);
    const metrics = () => page.locator('#prediction-metrics').locator('strong, span').allTextContents();
    const open = async query => {
        await page.goto(origin + '/html/rowcol.html' + query);
        await page.evaluate(async () => {
            const {keyboard, animationTimer} = await import(document.getElementById('rowcol-module').src);
            clearInterval(animationTimer);
            window.rcs = keyboard;
            keyboard.audio_checkbox.checked = false;
        });
        await ready();
    };
    const space = () => page.keyboard.press('Space');
    const step = (n=1) => page.evaluate(n => {
        for (let i=0; i<n; i++) rcs.update_scan_time(false);
    },n);
    const position = () => page.evaluate(() => [rcs.row_scan, rcs.col_scan]);
    const count = async n => {
        await page.selectOption('#prediction_count',String(n));
        await ready();
        assert.equal(new URL(page.url()).searchParams.get('words'), String(n));
    };
    const check = async (n,text,words) => {
        const req = requests.at(-1);
        assert.equal(req.nbest,n);
        assert.deepEqual(req.word_config,{beam_best:8,max_active_hypotheses:320});
        assert.equal(req.left_context,text);
        assert.equal(req.operation,'words');
        assert.equal(req.model,'subword');
        assert.equal(req.input_channel.complete_prior,0);
        assert.equal(req.input_events,undefined);
        const state = await page.evaluate(() => ({
            words:rcs.lm.word_predictions, typed:rcs.typed, displayed:rcs.textbox.text,
            widths:rcs.keygrid.x_positions.map(row=>row.length),
            validTimes:rcs.rel_click_times.every(Number.isFinite),
        }));
        assert.deepEqual(state,{words,typed:text,displayed:text,widths:[n,7,7,7,7,7,7,7],validTimes:true});
        assert.deepEqual(await position(),[words.length ? 0 : 1,-1]);
    };
    try {
        await open('');
        await check(7,'',initial);
        assert.ok(await page.locator('#prediction-metrics').isVisible());
        const [model,mean,max] = await metrics();
        assert.equal(model,'subword');
        assert.match(mean,/^\d+$/);
        assert.equal(mean,max);
        for (const invalid of ['0','8','1.5','abc']) {
            await open('?words='+invalid);
            await check(7,'',initial);
        }
        await open('?words=1');
        await check(1,'',['i']);
        await space(); await space(); await ready();
        await check(1,'i ',['i']);
        await open('?words=3');
        await check(3,'',initial.slice(0,3));
        await step(); await space(); await step(); await space(); await ready();
        await check(3,'e',completions.slice(0,3));
        // A changed count cancels the old column scan and supersedes a pending reply.
        await space();
        const delayed = holdNext();
        await page.selectOption('#prediction_count','2');
        const release = await delayed;
        await page.waitForFunction(()=>!rcs.fetched_words);
        await space();
        assert.deepEqual(await position(),[-1,-1]);
        await count(5);
        const beforeLateReply = await metrics();
        assert.equal(typeof release,'function');
        release();
        await page.waitForTimeout(50);
        assert.deepEqual(await metrics(),beforeLateReply);
        await check(5,'e',completions);
        await space(); await step(); await space(); await ready();
        await check(5,'everything ',['is','else']);
        await space(); await step(2);
        assert.deepEqual(await position(),[0,0]);
        await step(2);
        assert.deepEqual(await position(),[0,-1]);
        // A successful response may have no matches. Skip the empty row until the next edit.
        await space(); await space(); await ready();
        await check(5,'everything is ',[]);
        await space(); await space(); await ready();
        await check(5,'everything ',['is','else']);
        await step(); await space(); await space(); await ready(); // Undo the completion.
        await check(5,'e',completions);
        await step(); await space(); await space(); await ready();
        await check(5,'',initial.slice(0,5));
        for (const n of [4,6,7,1,2,3]) {
            await count(n);
            await check(n,'',initial.slice(0,n));
        }
        await step(7); await space(); await step(); await space(); await ready();
        await check(3,' ',initial.slice(0,3));

        // Control the round-trip times on a new page, including the initial request.
        await page.addInitScript(() => {
            window.elapsed = 0;
            performance.now = () => window.elapsed;
        });
        for (const [count, elapsed, expected] of [[3,120,['120','120']], [5,180,['90','120']]]) {
            const pending = holdNext();
            if (count === 3) await page.goto(origin + '/html/rowcol.html?model=ngram&words=3');
            else await page.selectOption('#prediction_count',String(count));
            const reply = await pending;
            if (count === 3) assert.deepEqual(await metrics(),['ngram','—','—']);
            await page.evaluate(ms => { window.elapsed=ms; },elapsed);
            reply();
            await page.waitForFunction(() => document.querySelector('#info_label').textContent.includes('Press Space'));
            assert.deepEqual(await metrics(),['ngram',...expected]);
        }
        await page.goto(origin + '/html/rowcol.html?emoji=true');
        assert.ok(await page.locator('#prediction-metrics').isHidden());
        assert.deepEqual(errors,[]);
        console.log('Predictive RCS counts, scan order, completion, Space and Undo passed');
    } finally {
        await page.close();
    }
}
