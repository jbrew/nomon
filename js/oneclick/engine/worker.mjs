/** Node-only, versioned JSON-lines host for the unchanged QuickClick engine. */
import {createInterface} from 'node:readline';
import {readdir, readFile, realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {createOneClickEngine, defaultLetterModel} from './session.mjs';
import {loadUnigrams} from './hybrid.mjs';

const PROTOCOL_VERSION = 1;
const engineDirectory = new URL('./', import.meta.url);
let engine = null;
let lastId = 0;

class ProtocolError extends Error {}

function finiteJSON(value, key = '') {
    if (typeof value === 'number' && !Number.isFinite(value)) {
        throw new ProtocolError(`Non-finite number at ${key || 'root'}; protocol v1 requires finite JSON numbers`);
    }
    if (value && typeof value === 'object') {
        for (const [name, item] of Object.entries(value)) finiteJSON(item, `${key}.${name}`);
    }
}

async function metadata() {
    // Hash names and bytes with length boundaries; include the worker/protocol itself.
    const files = (await readdir(engineDirectory)).filter(name => name.endsWith('.mjs')).sort();
    const hash = createHash('sha256');
    for (const name of files) {
        const bytes = await readFile(new URL(name, engineDirectory));
        hash.update(`${Buffer.byteLength(name)}:${name}:${bytes.length}:`);
        hash.update(bytes);
    }
    return {
        protocolVersion: PROTOCOL_VERSION,
        nodeVersion: process.version,
        enginePath: await realpath(fileURLToPath(new URL('./index.mjs', import.meta.url))),
        sourceSha256: hash.digest('hex'),
        sourceFiles: files,
    };
}

function object(value) {
    return value !== null && typeof value === 'object' && !Array.isArray(value);
}

async function handle(request) {
    if (!object(request) || !Number.isSafeInteger(request.id) || request.id <= lastId) {
        throw new ProtocolError('Requests require a strictly increasing positive safe-integer id');
    }
    lastId = request.id;
    if (request.op === 'open') {
        if (engine) throw new ProtocolError('Session already open');
        if (request.protocolVersion !== PROTOCOL_VERSION) throw new ProtocolError('Expected protocolVersion 1');
        if (request.config !== undefined && !object(request.config)) throw new ProtocolError('config must be an object');
        const config = request.config ?? {};
        if (config.spin || config.eow) config.unigrams = await loadUnigrams(config.letterModel ?? defaultLetterModel(config));
        engine = createOneClickEngine(config);
        return {metadata: await metadata()};
    }
    if (!engine) throw new ProtocolError('Open a session first');
    switch (request.op) {
        case 'dispatch':
            if (!object(request.event)) throw new ProtocolError('event must be an object');
            return engine.dispatch(request.event);
        case 'snapshot': return engine.getSnapshot();
        case 'close': return {closed: true};
        default: throw new ProtocolError(`Unknown operation: ${request.op}`);
    }
}

function write(message) {
    finiteJSON(message);
    return new Promise((resolve, reject) => {
        process.stdout.write(JSON.stringify(message) + '\n', error => error ? reject(error) : resolve());
    });
}

const lines = createInterface({input: process.stdin, crlfDelay: Infinity, terminal: false});
try {
    if (Number(process.versions.node.split('.')[0]) < 22) throw new ProtocolError('Node 22 or newer is required');
    for await (const line of lines) {
        let request;
        try {
            request = JSON.parse(line);
            finiteJSON(request); // JSON.parse permits numeric overflow (e.g. 1e999).
            const result = await handle(request);
            await write({id: request.id, ok: true, result});
            if (request.op === 'close') break;
        } catch (error) {
            const id = Number.isSafeInteger(request?.id) ? request.id : null;
            await write({id, ok: false, error: {
                code: error instanceof ProtocolError || error instanceof SyntaxError ? 'PROTOCOL_ERROR' : 'ENGINE_ERROR',
                message: error.message,
            }});
            process.exitCode = 1;
            break; // An engine event may have partially mutated state. Never resume/retry it.
        }
    }
} catch (error) {
    console.error(`QuickClick worker: ${error.message}`);
    process.exitCode = 1;
} finally {
    lines.close();
    process.stdin.destroy();
}
