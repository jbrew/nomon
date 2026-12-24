// What is likely to come next after a text, from the lab's TextSlinger server. Asked once a word, with the text and
// nothing about how it was typed.
import {PredictionClient} from '../js/oneclick/vendor/textslinger/client.mjs';
import {alphabet} from './words.mjs';

const SERVER = 'https://textslinger.imagineville.org:8443';
const RECENT = 200; // characters of the text to send

export class NextWords {
    constructor() {
        this.session = crypto.randomUUID();
        this.count = 0;
        this.known = new Map();
    }

    connect() {
        this.opening ??= (async () => {
            const client = new PredictionClient(SERVER, 'websocket');
            await client.open();
            client.socket.addEventListener('close', () => {this.opening = null;});
            return client;
        })().catch(error => {
            this.opening = null;
            throw error;
        });
        return this.opening;
    }

    // [[word, chance], ...], the likeliest first
    async after(text) {
        const left = text.slice(-RECENT);
        if (this.known.has(left)) return this.known.get(left);
        const client = await this.connect(), id = ++this.count;
        const {response} = await client.predict({
            operation: 'words', model: 'subword', lane: 'next', session_id: this.session, revision: id, request_id: String(id),
            left_context: left, nbest: 300, word_spelling_characters: [...alphabet], word_ending_characters: [' '],
            input_channel: {complete_prior: 0}, word_config: {beam_best: 8, max_active_hypotheses: 320},
        });
        if (response.status === 'replaced') return null;
        if (response.status !== 'ok') throw new Error(`TextSlinger: ${response.error ?? response.status}`);
        const words = response.data.words.predictions.map(({word, probability}) => [word, Math.exp(Number(probability.log_retained_joint_mass))])
            .filter(([, chance]) => chance > 0);
        this.known.set(left, words);
        return words;
    }
}
