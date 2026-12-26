// Answers the lab's keyboards as TextSlinger's client does, with SmolLM2 in the browser. scripts/smollm2-pages.mjs puts it
// in the client's place.
import {unigrams} from '../js/oneclick/engine/hybrid-words.mjs';
import {alphabet} from '../js/oneclick/engine/letter-tables.mjs';
import {Search} from './search.mjs';
import {SmolLM2} from './smollm2.mjs';

const TRUST = 0.9; // how much of the next word to leave to the model. The rest goes by how common each word is.

function show(message) {
    const status = document.getElementById('smollm2') ?? document.body.appendChild(Object.assign(document.createElement('output'), {id: 'smollm2'}));
    status.style.cssText = 'position: fixed; left: 0; bottom: 0; z-index: 10000; padding: 8px; background: #fff; color: #000; font: 16px system-ui, sans-serif';
    status.hidden = !message;
    status.textContent = message;
}

const model = new SmolLM2(unigrams, done => show(`Downloading SmolLM2, ${Math.round(100 * done)}%`));
const search = new Search(model.words), all = model.common.reduce((sum, c) => sum + c, 0);

export class PredictionClient {
    socket = new EventTarget(); // which never closes

    async open() {
        try {
            await model.open();
            show('');
        } catch (error) {
            show(error.message);
            parent.postMessage({trouble: error.message}, location.origin); // for try/, which goes back to a model that works
            await new Promise(() => {}); // trying again wouldn't help
        }
    }

    async predict({request_id, lane, left_context, nbest, input_channel, input_events = []}) {
        // Row and column scanning asks for words that go on from the letters at the end of the text
        const [, left, begin] = lane === 'completion' ? left_context.match(/^(.*?)(\S*)$/s) : [null, left_context, ''];
        const chances = (await model.chances(left)).map((chance, i) => TRUST * chance + (1 - TRUST) * model.common[i] / all);
        const events = input_events.map(({alternatives}) => {
            const row = new Array(alphabet.length).fill(-Infinity);
            for (const {character, log_likelihood} of alternatives) row[alphabet.indexOf(character)] = Number(log_likelihood === '-inf' ? -Infinity : log_likelihood);
            return row;
        });
        const words = search.find({chances, events, complete: input_channel.complete_prior, most: nbest, begin});
        return {response: {request_id, status: 'ok', data: {words}}};
    }

    close() {}
}
