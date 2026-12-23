// Standalone callers can create a Hybrid session synchronously. The browser and
// worker use session.mjs directly so only Hybrid sessions load the word list.
import {createOneClickEngine as createSession} from './session.mjs';
import {unigrams} from './hybrid-words.mjs';

export {CLOCK_IDS, isLikelyCount, rankWords} from './session.mjs';

export function createOneClickEngine(options = {}) {
    return createSession({...options, unigrams: options.unigrams ?? unigrams});
}
