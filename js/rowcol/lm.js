import {createTextSlingerTransport} from '../oneclick/textslinger-transport.mjs';

// Scanned letters are an exact prefix. Only the current word is replaced on selection.
export class LanguageModel {
    constructor(parent, model) {
        this.parent = parent;
        this.word_predictions = [];
        this.request = createTextSlingerTransport({
            model,
            onStatus: message => parent.show_status(message),
        });
    }

    predict(left, prefix, count) {
        this.word_predictions = [];
        this.request([{type: 'complete-words', left: left + prefix, count}], event => {
            const matches = event.data.prefix.map(candidate => candidate.text)
                .filter(word => word.startsWith(prefix));
            this.word_predictions = [...new Set(matches)].slice(0, count);
            this.parent.on_word_load();
        });
    }
}
