import test from 'node:test';
import assert from 'node:assert/strict';
import {focusFrames, HoldSwitch, SwitchFocus, switchTiming} from '../../js/oneclick/single-switch.mjs';

test('hold requires one switch, ignores rotations and supports a custom threshold', () => {
    const read = query => switchTiming(new URLSearchParams(query));
    assert.deepEqual(read('mode=hold&holdMs=250'), {letterSpeed:5, wordSpeed:5});
    assert.equal(read('switches=1&holdMs=250').letterRotations, 1.5);
    const hold = 'switches=1&mode=hold';
    assert.deepEqual(read(hold + '&layout=spin&rotations=1'), {letterSpeed:2, wordSpeed:3, holdMs:400});
    for (const ms of [250, 400, 600]) {
        assert.deepEqual(read(hold + '&wordSpeed=6&holdMs=' + ms), {letterSpeed:5, wordSpeed:6, holdMs:ms});
    }
    for (const value of ['', '0', '-1', '3.5', '20ms', '2147483648']) {
        assert.equal(read(hold + '&holdMs=' + value).holdMs, 400);
    }
});

test('hold fires once at the threshold and keeps the original aim until release', t => {
    t.mock.timers.enable({apis:['setTimeout']});
    let now = 0;
    const choices = [];
    const input = new HoldSwitch(400, (held, {aim, gesture}) => choices.push({held, aim, gesture}), () => now);
    input.start('first');
    input.start('repeat');
    now = 399;
    t.mock.timers.tick(400); // An early timer needs another tick.
    assert.equal(choices.length, 0);
    now++;
    t.mock.timers.tick(1);
    assert.deepEqual(choices, [{held:true, aim:'first', gesture:{type:'hold', duration_ms:null}}]);
    input.start('still down');
    now = 700;
    input.release();
    input.release();
    t.mock.timers.tick(1000);
    assert.equal(choices.length, 1);
    assert.equal(choices[0].gesture.duration_ms, 700);
});

test('release handles taps, a delayed threshold callback and cancelled presses', t => {
    t.mock.timers.enable({apis:['setTimeout']});
    let now = 0;
    const choices = [];
    const input = new HoldSwitch(400, (held, {gesture}) => choices.push([held, gesture]), () => now);
    input.start();
    now += 399;
    input.release();
    input.start();
    now += 400;
    input.release();
    input.start();
    input.cancel();
    now += 500;
    t.mock.timers.tick(500);
    input.release();
    assert.deepEqual(choices, [
        [false, {type:'tap', duration_ms:399}],
        [true, {type:'hold', duration_ms:400}],
    ]);
});

test('one switch is opt-in and both rotation counts default to 1.5', () => {
    const read = query => switchTiming(new URLSearchParams(query));
    const shared = n => ({letterSpeed: 5, wordSpeed: 5, letterRotations: n, wordRotations: n});
    for (const q of ['', 'rotations=2', 'switches=2', 'switches=01', 'switches=0']) {
        assert.deepEqual(read(q), {letterSpeed:5, wordSpeed:5});
    }
    for (const value of ['', '-1', '0', '1s', 'NaN', 'Infinity', '0xff']) {
        assert.deepEqual(read('switches=1&rotations=' + value), shared(1.5));
    }
    assert.deepEqual(read('switches=1'), shared(1.5));
    assert.deepEqual(read('switches=1&rotations=1'), shared(1));
    assert.deepEqual(read('layout=top6&switches=1&rotations=.5'), shared(0.5));
    assert.deepEqual(read('switches=1&rotations=1.25'), shared(1.25));
    assert.deepEqual(read('switches=1&letterSpeed=7&wordSpeed=12&letterRotations=1.25&wordRotations=.75'),
        {letterSpeed:7, wordSpeed:12, letterRotations:1.25, wordRotations:0.75});
    assert.deepEqual(read('switches=1&letterSpeed=1&wordSpeed=20&rotations=.5&wordRotations=2'),
        {letterSpeed:1, wordSpeed:20, letterRotations:0.5, wordRotations:2});
    assert.deepEqual(read('switches=1&letterSpeed=0&wordSpeed=21&letterRotations=0&wordRotations=bad&rotations=2'), shared(2));
    assert.deepEqual(read('switches=1&letterSpeed=5.1&wordSpeed=8&letterRotations=2'),
        {letterSpeed:5, wordSpeed:8, letterRotations:2, wordRotations:1.5});
});

test('two switches accept separate speeds without enabling focus windows', () => {
    const read = query => switchTiming(new URLSearchParams(query));
    const speeds = (letterSpeed,wordSpeed) => ({letterSpeed,wordSpeed});
    assert.deepEqual(read('letterSpeed=2&wordSpeed=5'), speeds(2,5));
    assert.deepEqual(read('switches=2&letterSpeed=7&wordSpeed=8&rotations=3'), speeds(7,8));
    assert.deepEqual(read('letterSpeed=1'), speeds(1,5));
    assert.deepEqual(read('wordSpeed=20'), speeds(5,20));
    assert.deepEqual(read('letterSpeed=0&wordSpeed=21'), speeds(5,5));
    assert.deepEqual(read('letterSpeed=3.5&wordSpeed=9'), speeds(5,9));
    assert.deepEqual(read('letterSpeed=4&wordSpeed=bad'), speeds(4,5));
    assert.deepEqual(read('switches=2&letterRotations=1&wordRotations=2'), speeds(5,5));
    assert.deepEqual(switchTiming(new URLSearchParams(), 8), speeds(8,8));
});

test('Spin uses independent layout speeds in both switch modes, including invalid or omitted overrides', () => {
    const read = query => switchTiming(new URLSearchParams('layout=spin' + query), 8);
    assert.deepEqual(read(''), {letterSpeed:2, wordSpeed:3});
    assert.deepEqual(read('&letterSpeed=4'), {letterSpeed:4, wordSpeed:3});
    assert.deepEqual(read('&wordSpeed=5'), {letterSpeed:2, wordSpeed:5});
    assert.deepEqual(read('&letterSpeed=0&wordSpeed=bad'), {letterSpeed:2, wordSpeed:3});
    assert.deepEqual(read('&switches=1'), {letterSpeed:2, wordSpeed:3, letterRotations:1.5, wordRotations:1.5});
    assert.deepEqual(read('&switches=1&letterSpeed=9&wordSpeed=21&rotations=2'),
        {letterSpeed:9, wordSpeed:3, letterRotations:2, wordRotations:2});
});

const state = {letters: {num_divs_time: 21}, words: {num_divs_time: 91}, word_response_complete: true};
function advance(focus, frames, ready = true) {
    for (let i = 0; i < frames; i++) focus.advance({...state, word_response_complete: ready});
}

test('each group fades only in its last quarter-turn, resetting on a press or a switch', () => {
    const focus = new SwitchFocus(2, 1.5);
    // 42 letter frames at 21 per turn, then 137 word frames at 91 per turn.
    for (const [full, total] of [[36, 42], [114, 137]]) {
        advance(focus, full);
        assert.equal(focus.fade, 0);
        for (let i = full + 1; i < total; i++) {
            const previous = focus.fade;
            advance(focus, 1);
            assert.ok(focus.fade > previous && focus.fade < 1);
        }
        advance(focus, 1);
        assert.equal(focus.fade, 0);
    }
    advance(focus, 41);
    assert.ok(focus.fade > 0);
    focus.reset();
    assert.equal(focus.fade, 0);
});

test('a quarter-turn warning follows the clock speed and fits even a shorter window', () => {
    const focus = new SwitchFocus(3, 0.1);
    const clocks = {letters: {num_divs_time: 56}, words: {num_divs_time: 40}, word_response_complete: true};
    const tick = n => { for (let i = 0; i < n; i++) focus.advance(clocks); };
    tick(154); // 2.75 turns
    assert.equal(focus.fade, 0);
    tick(7);
    assert.equal(focus.fade, 0.5);
    tick(7);
    assert.equal(focus.group, 'words');
    assert.equal(focus.fade, 0);
    tick(2);
    assert.equal(focus.fade, 0.5);
    tick(2);
    assert.equal(focus.group, 'letters');
    assert.equal(focus.fade, 0);
});

test('count turns of the active group, round up to a frame and restart on a press', () => {
    const focus = new SwitchFocus(1.5);
    advance(focus, 30);
    focus.reset();
    advance(focus, 31);
    assert.equal(focus.group, 'letters');
    assert.equal(focus.progress,31/32);
    advance(focus, 1);
    assert.equal(focus.group, 'words');
    assert.equal(focus.progress, 0);
    advance(focus, 136);
    assert.equal(focus.group, 'words');
    advance(focus, 1);
    assert.equal(focus.group, 'letters');
    advance(focus, 32);
    focus.reset();
    assert.equal(focus.group, 'letters');
    assert.equal(focus.frames, 0);
});

test('the timing preview and timer round fractional turns to the same animation boundary', () => {
    assert.equal(focusFrames(91,1.5),137);
    assert.equal(focusFrames(50,0.14),7);
    assert.equal(focusFrames(21,0.001),1);
});

test('a late reply cannot expose old words or consume the word selection window', () => {
    const focus = new SwitchFocus(1);
    advance(focus, 100, false);
    assert.equal(focus.group, 'letters');
    assert.equal(focus.waiting, true);
    assert.equal(focus.progress, 1);
    assert.equal(focus.fade, 0);
    advance(focus, 1);
    assert.equal(focus.group, 'words');
    assert.equal(focus.waiting, false);
    advance(focus, 90);
    assert.equal(focus.group, 'words');
    advance(focus, 1);
    assert.equal(focus.group, 'letters');
});

test('after committing a word, prediction latency does not consume word focus', () => {
    const focus = new SwitchFocus(1.5);
    focus.reset('words', true);
    advance(focus, 300, false);
    assert.equal(focus.frames, 0);
    assert.equal(focus.group, 'words');
    focus.reset('words');
    advance(focus, 136);
    assert.equal(focus.group, 'words');
    advance(focus, 1);
    assert.equal(focus.group, 'letters');
});

test('each group has its own rotation budget, including after a late reply', () => {
    const focus = new SwitchFocus(1.25, 0.5);
    advance(focus,26);
    assert.equal(focus.group,'letters');
    advance(focus,1,false);
    assert.equal(focus.waiting,true);
    advance(focus,1);
    assert.equal(focus.group,'words');
    advance(focus,45);
    assert.equal(focus.group,'words');
    advance(focus,1);
    assert.equal(focus.group,'letters');
    advance(focus,27);
    assert.equal(focus.group,'words');
});
