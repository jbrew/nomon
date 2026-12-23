import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {createOneClickEngine} from '../../js/oneclick/engine/index.mjs';

const worker = fileURLToPath(new URL('../../js/oneclick/engine/worker.mjs', import.meta.url));
const open = (config = {}) => ({id: 1, op: 'open', protocolVersion: 1, config});
function run(requests, raw = false) {
    const input = raw ? requests : requests.map(r => JSON.stringify(r)).join('\n') + '\n';
    const processResult = spawnSync(process.execPath, [worker], {input, encoding: 'utf8', timeout: 5000, maxBuffer: 8 * 1024 * 1024});
    assert.ifError(processResult.error);
    return {...processResult, messages: processResult.stdout.trim().split('\n').filter(Boolean).map(line => JSON.parse(line))};
}

test('open metadata identifies sources and does not initialize the engine; EOF exits', () => {
    const first = run([open(), {id: 2, op: 'snapshot'}]);
    assert.equal(first.status, 0, first.stderr);
    const metadata = first.messages[0].result.metadata;
    assert.equal(metadata.protocolVersion, 1);
    assert.equal(metadata.nodeVersion, process.version);
    assert.match(metadata.sourceSha256, /^[a-f0-9]{64}$/);
    assert.ok(metadata.sourceFiles.includes('index.mjs'));
    assert.ok(metadata.sourceFiles.includes('worker.mjs'));
    assert.equal(first.messages[1].result.ready, false);
    assert.equal(metadata.sourceSha256, run([open()]).messages[0].result.metadata.sourceSha256);
});

test('workers default to hybrid across layouts and respect explicit letter models', () => {
    for (const layout of [{}, {likelyCount:3}, {spin:true}, {eow:true}]) for (const letterModel of [undefined, 'hybrid', 'bigram', 'trigram']) {
        const result = run([open({...layout,letterModel}), {id:2,op:'snapshot'}]);
        assert.equal(result.status,0,result.stderr);
        assert.equal(result.messages[1].result.letter_model,letterModel ?? 'hybrid');
    }
});

test('dispatch and snapshots match direct execution; close terminates without reading more requests', () => {
    const config = {rotateIndex: 20, useClickOffset: true, letterModel:'trigram', uniformWeight:0.02};
    const events = [{type: 'initialize', time: 0}];
    events.push({type: 'prediction-response', time: 0.2, data: {prefix: [{text: "café'\n☕", logprob: -0.4}], best: []}},
        {type: 'frame', group: 'letters', time: 0.24}, {type: 'frame', group: 'words', time: 0.241},
        {type: 'space', time: 0.25});
    const requests = [open(config), ...events.map((event, i) => ({id: i + 2, op: 'dispatch', event})),
        {id: events.length + 2, op: 'snapshot'}, {id: events.length + 3, op: 'close'}, {id: events.length + 4, op: 'invalid'}];
    const result = run(requests);
    assert.equal(result.status, 0, result.stderr);
    const direct = createOneClickEngine(config);
    for (let i = 0; i < events.length; i++) assert.deepEqual(result.messages[i + 1], {
        id: i + 2, ok: true, result: direct.dispatch(events[i]),
    });
    assert.deepEqual(result.messages.at(-2).result, direct.getSnapshot());
    assert.deepEqual(result.messages.at(-1).result, {closed: true});
    assert.equal(result.messages.length, requests.length - 1);
});

for (const [name, requests] of [
    ['unsupported version', [{...open(), protocolVersion: 99}]],
    ['duplicate request ID', [open(), {id: 1, op: 'snapshot'}]],
    ['snapshot before open', [{id: 1, op: 'snapshot'}]],
    ['duplicate open', [open(), {...open(), id: 2}]],
    ['unknown operation', [open(), {id: 2, op: 'bogus'}]],
    ['engine exception', [open(), {id: 2, op: 'dispatch', event: {type: 'space', time: 0}}]],
]) test(`fatal error: ${name}`, () => {
    const result = run(requests);
    assert.equal(result.status, 1);
    assert.equal(result.messages.at(-1).ok, false);
    assert.equal(typeof result.messages.at(-1).error.message, 'string');
});

test('malformed JSON and numeric overflow produce errors, never corrupted output', () => {
    for (const line of ['not json\n', '{"id":1,"op":"open","protocolVersion":1,"config":{"rotateIndex":1e999}}\n']) {
        const result = run(line, true);
        assert.equal(result.status, 1);
        assert.equal(result.messages[0].ok, false);
        assert.equal(result.messages[0].error.code, 'PROTOCOL_ERROR');
    }
});

test('non-finite engine output is a fatal error rather than JSON null', () => {
    const result = run([open({letterModel:'replay'}), {id: 2, op: 'dispatch', event: {type: 'initialize', time: 0}},
        {id: 3, op: 'dispatch', event: {type: 'character-response', index: 0, time: 0, data: {results: []}}}]);
    assert.equal(result.status, 1);
    assert.equal(result.messages.at(-1).ok, false);
    assert.match(result.messages.at(-1).error.message, /Non-finite/);
});
