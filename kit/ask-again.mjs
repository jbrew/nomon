// Asks the lab's server for Nomon's guesses. Now and then it answers with an error page, and Nomon has no clocks until it has
// the guesses for the text as it is, so those are asked for until they come.
const LONGEST = 30; // seconds between two tries
const QUIET = 2; // seconds without an answer before the page says so

const say = trouble => parent.postMessage({trouble}, location.origin); // try/ shows it

export async function ask(url, onAnswer, kind) {
    for (let wait = 1; ; wait = Math.min(LONGEST, 2 * wait)) {
        let answer;
        try {
            const response = await fetch(url);
            if (!response.ok) throw new Error(response.status);
            answer = await response.json();
        } catch {
            if (!kind.endsWith('_base')) return; // the guesses after each possible choice, which Nomon asks for again once one is made
            if (wait >= QUIET) say("Can't reach the language model");
            await new Promise(done => setTimeout(done, 1000 * wait));
            continue;
        }
        if (wait > QUIET) say('');
        return onAnswer(answer, kind);
    }
}
