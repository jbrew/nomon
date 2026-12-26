// QuickClick's engine, with the policy of the lab's simulator for which clock to press
import {createOneClickEngine} from '../../js/oneclick/engine/index.mjs';
import {wordRequest, wordResponse} from '../../js/oneclick/textslinger-transport.mjs';
import {alphabet} from '../../js/oneclick/engine/letter-tables.mjs';
import {WordPolicy, UnresolvedWordError} from '../../scripts/word-policy.mjs';
import {search} from './guesses.mjs';

const TICK = 0.04, HOLD = 0.4;
const CHOOSER = 3; // the turn of the two group clocks
const LAYOUTS = {top: {}, top5: {top5: true}, top6: {top6: true}, likely: {likelyCount: 3}, eow: {eow: true}, spin: {spin: true}};

export class QuickClick {
    // switches: 2, 1 with letters and words taking turns, 'hold' for a long press, or 'groups' for Owen McGirr's group clocks. letters and words: the speeds, from 1 to 20.
    constructor({layout = 'top', switches = 2, letters = 5, words = letters, seed = 0, turns = 1.5}) {
        Object.assign(this, {switches, turns});
        this.engine = createOneClickEngine({...LAYOUTS[layout], rotateIndex: letters, wordRotateIndex: words, phaseSeed: seed});
    }

    start(now) {
        this.at = {letters: now, words: now};
        this.turnsFrom = now;
        this.send({type: 'initialize', time: now});
    }

    // Answers the engine's questions at once, as SmolLM2 does within 0.1 seconds
    send(event) {
        const {effects} = this.last = this.engine.dispatch(event);
        for (const effect of effects) {
            if (effect.type !== 'predict-words') continue;
            const {spin, eowRevision, wordRevision, distribs} = effect;
            const answer = completeOnly => {
                const {input_channel, input_events, nbest} = wordRequest(effect, completeOnly);
                const events = input_events.map(({alternatives}) => {
                    const row = new Array(alphabet.length).fill(-Infinity);
                    for (const {character, log_likelihood} of alternatives) row[alphabet.indexOf(character)] = log_likelihood === '-inf' ? -Infinity : log_likelihood;
                    return row;
                });
                const words = search.find({chances: this.guesses.chances, events, complete: input_channel.complete_prior, most: nbest});
                return wordResponse({words}, distribs.length, spin?.length === 0 && distribs.length > 0)[0];
            };
            const reply = message => {this.last = this.engine.dispatch({...message, time: event.time});};
            if (spin) reply({...answer(), spin});
            else if (eowRevision === undefined) reply({...answer(), wordRevision});
            else {
                reply({...answer(), eowRevision});
                if (distribs.length) reply({type: 'eow-response', eowRevision, data: answer(true).data});
            }
        }
        this.state = this.last.snapshot;
    }

    expect(guesses) { this.guesses = guesses; }

    // Moves a group's hands on to a moment, in the steps of 0.04 seconds that the page takes
    advance(group, now) {
        const ticks = Math.floor((now - this.at[group]) / TICK + 1e-9);
        if (ticks <= 0) return;
        this.at[group] += ticks * TICK;
        this.send({type: 'frame', group, ticks, time: this.at[group]});
    }

    noon(group, id) {
        const {phases, period, num_divs_time, latest_time} = this.state[group], first = latest_time + period / 2 - phases[id] * period / num_divs_time;
        return from => first + Math.ceil((from - first) / period) * period;
    }

    // With one switch the letters and the words take turns, and only one group can be pressed at a time
    inTurn(group, next) {
        if (this.switches !== 1) return next;
        const {letters, words} = this.state, spans = [this.turns * letters.period, this.turns * words.period], both = spans[0] + spans[1];
        return from => {
            for (let noon = next(from), tries = 0; ; noon = next(noon + 0.001), tries++) {
                const into = (noon - this.turnsFrom) % both, isLetters = into < spans[0];
                if (isLetters === (group === 'letters') || tries > 200) return noon;
            }
        };
    }

    // With group clocks, one press chooses letters or words first. Letters stay chosen until a press for the Words clock,
    // which turns among them. If that press was too far from noon it was for a letter, and the time comes back in a list.
    chooseGroup(group, now, person, tally) {
        if (this.group === group) return now;
        const {period} = this.state.letters, first = this.group ? period / 2 : now + CHOOSER * (group === 'letters' ? 0.25 : 0.75), turn = this.group ? period : CHOOSER;
        const time = person.press(now, from => first + Math.ceil((from - first) / turn) * turn), late = (time - first) / turn;
        tally.presses++;
        if (this.group && Math.abs(late - Math.round(late)) * turn > Math.min(0.36, 0.14 * turn) / 2) {
            this.act('letters', time);
            return [time];
        }
        this.group = this.group || Math.abs(late - Math.round(late)) < 0.25 ? group : group === 'letters' ? 'words' : 'letters';
        return this.group === group ? time : this.chooseGroup(group, time, person, tally);
    }

    act(group, time) {
        this.advance('letters', time);
        this.advance('words', time);
        this.send({type: group === 'letters' ? 'space' : 'enter', time});
    }

    // Types one word. Returns the time when it's done.
    type(word, now, person, tally) {
        const policy = new WordPolicy(word);
        for (;;) {
            const before = this.state, action = policy.next(before), {group, id} = action;
            if (this.switches === 'groups') {
                const chosen = this.chooseGroup(group, now, person, tally);
                now = chosen[0] ?? chosen;
                if (chosen[0]) continue;
                this.group = group === 'letters' ? group : null;
            }
            const time = person.press(now, this.inTurn(group, this.noon(group, id)));
            this.act(group, time);
            tally.presses++;
            if (group === 'letters') tally.letters++;
            now = time + (this.switches === 'hold' ? group === 'letters' ? person.tap : HOLD : 0);
            this.turnsFrom = now;
            if (action.role === 'letter' || !policy.accept(before, this.state, action)) continue;
            if (policy.committed !== word) tally.wrong++;
            return now;
        }
    }
}

export {UnresolvedWordError};
