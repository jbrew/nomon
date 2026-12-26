// Runs many trials on a few threads. Each job is {kind, settings, person, guesses, seed}, and the results come in the same order.
import {Worker, isMainThread, parentPort, workerData} from 'node:worker_threads';
import {readFileSync} from 'node:fs';

const {sentences} = JSON.parse(readFileSync(new URL('sentences.json', import.meta.url)));

// from and count: which of the sentences they type
export function runAll(jobs, {from = 0, count = sentences.length, threads = 4} = {}) {
    const results = new Array(jobs.length);
    let next = 0;
    return Promise.all(Array.from({length: Math.min(threads, jobs.length)}, () => new Promise((resolve, reject) => {
        const worker = new Worker(new URL(import.meta.url), {workerData: {from, count}});
        const give = () => next < jobs.length ? worker.postMessage([next, jobs[next++]]) : worker.terminate().then(resolve);
        worker.on('message', ([at, result]) => {
            results[at] = result;
            give();
        }).on('error', reject);
        give();
    }))).then(() => results);
}

if (!isMainThread) {
    const {trial} = await import('./trial.mjs'), typed = sentences.slice(workerData.from, workerData.from + workerData.count);
    parentPort.on('message', ([at, job]) => parentPort.postMessage([at, trial({...job, sentences: typed})]));
}

export {sentences};
