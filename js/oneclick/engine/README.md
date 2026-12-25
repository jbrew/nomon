# Shared QuickClick engine

`index.mjs` provides the standalone browser and Node entry point for the [shared engine](session.mjs) used by `html/oneclick.html`. It imports only local `.mjs` files and has no DOM, canvas, HTTP, timer, or wall-clock dependency. No build step or runtime npm dependencies are required.

The host owns event delivery and prediction transport. The engine owns observations, phases, prediction interpretation and placement, selections, committed text, Undo, and the Gaussian click-delay model. Each call to `createOneClickEngine` creates an independent session.

## Import and lifecycle

Browser module (adjust the URL to the page):

```html
<script type="module">
  import {createOneClickEngine} from '../js/oneclick/engine/index.mjs';
  const engine = createOneClickEngine();
  const {snapshot, effects} = engine.dispatch({type: 'initialize', time: 0});
  // Send effects to your prediction service, then dispatch its responses.
</script>
```

Node, from the repository root:

```js
import {createOneClickEngine} from './js/oneclick/engine/index.mjs';
const engine = createOneClickEngine({rotateIndex: 5});
const {snapshot, effects} = engine.dispatch({type: 'initialize', time: 0});
```

Run `node examples/engine-replay.mjs` for a complete initialization, click, and prediction-response example with fixed responses. The Python bridge in the sibling simulator checkout can send the same events to the persistent Node worker described below.

Configuration supports `rotateIndex` (integer 0–20, default 2 in Spin and 5 elsewhere), `useClickOffset` (default true), `wordsPerLetter` (1 to `n_pred`, default `n_pred`: the most completions one letter's key may show; the clock IDs keep `n_pred` slots per letter, so only which words are placed changes) and `commands` (default none). An always-visible command such as `{always: true, label: 'Settings', name: 'settings'}` takes precedence and preserves the current observations and predictions when selected. A word-triggered or idle command uses `CLOCK_IDS.command`. Selecting it with Enter sets `last_selection.command` for the host and clears pending letters by default. Set `preserveInput: true` on an idle command to retain the current observations and predictions without requesting a refresh. `{word: 'set', label: 'Settings'}` is offered when the letters typed so far can be the word (the literal decode or a BEST word); `{idle: true, label: 'Settings', name: 'settings'}` is offered after the host dispatches `{type: 'idle'}` (for example after a 10-second rest), until the next press. Without commands the words group and snapshots are exactly as before. Shared defaults live in `config.mjs` and `keyboard-config.mjs`; the existing UI configuration modules re-export them. The alphabet is a–z and apostrophe, in that order. There are 27 likelihoods per click; EOW is not a 28th symbol.

Enter selects the active word clock closest to the learned click delay: `abs(clickResidual - offset)`. This applies to prefix, BEST, literal, and Undo clocks. The offset is zero until three non-Undo commits have trained the model, then it is the model's current mean (`delay_model.mu`). Training still uses the original, uncompensated residual, so compensation does not get subtracted twice. Between-word Undo restores the previous model update; if that drops the sample count below three, compensation becomes zero again. The browser and Node engine share this default. Set `useClickOffset: false` explicitly to reproduce the original uncompensated Enter behavior. Space likelihood calculations are unchanged.

Simulators can carry calibration into a new phrase by passing `initialDelay: {mu, sigma2, n_samples}` to `createOneClickEngine`. The engine copies the mean in seconds, positive variance in seconds squared and nonnegative integer sample count. The new phrase starts with empty text and Undo history. Undo can return the model to this starting calibration. A fresh session defaults to 50 ms mean, 120 ms standard deviation and zero learned clicks.

Set `wordRotateIndex` (integer 0–20) to give the word group its own speed. If omitted, word clocks start at speed 3 in Spin. Other layouts use the letter speed at initialization. Both groups continue to receive frames regardless of which physical switch is active. The browser controls focus and routes presses. The engine applies the corresponding group's period to selection timing.

## TextSlinger word searches

The [TextSlinger transport](../textslinger-transport.mjs) sets `word_config: {beam_best: 8, max_active_hypotheses: 320}` on every word request, including word starts, the EOW menu and all shorter lengths in Spin. QuickClick requests up to 200 candidates for word starts and mixed searches, and seven for complete-input-only searches. If you implement your own host, use `wordRequest(effect)` for the main request and `wordRequest(effect, true)` for the additional EOW menu request.

## Letter click scoring

Every QuickClick layout accepts `uniformWeight` in the browser URL and engine configuration. Pass a finite fraction in [0, 1]. The default is 0.01 for Spin and 0 elsewhere. Invalid URL values use the layout default. Invalid engine values throw a range error. The historical replay mode always uses the original Gaussian observations.

For Gaussian log density `g`, weight `w` and the letter rotation period `T` in seconds at that press, the engine stores `log((1 - w) * exp(g) + w / T)`. At zero weight it keeps the original log density exactly. Local letter ranking and word search receive the same evidence. The engine applies the mixture once per letter before EOW combines repeated passes or Spin folds the evidence. Keep TextSlinger's `uniform_mixture_probability` at zero. Enter and menu selection, timing calibration and Spin's restart prior are independent of this setting.

Snapshots and trial reports expose `uniform_weight`. In Spin, `spinUniformWeight` is an alias used only when `uniformWeight` is absent. The existing `spin.uniform_weight` snapshot field and `spin_uniform_weight` report field carry the same value.

## Local letter models

All QuickClick layouts default to `letterModel: 'hybrid'` and accept `'bigram'` and `'trigram'`. The browser and Node worker share [the generated tables](letter-tables.mjs). Initialization requests only word predictions. The first word response makes the keyboard ready.

At each word boundary the bigram and trigram use the distribution following a space. After one press the bigram uses that press alone and the trigram uses a space followed by that press. After two or more presses the trigram uses the two latest positions. Spin uses consecutive raw presses across possible spelling passes. Each timing row is normalized independently over the 27 characters. The bigram weights rows by the last distribution and the trigram weights each pair by the product of the two distributions. These weights affect letter placement only. Recognition still receives the original timing evidence.

The extractor starts KenLM with an empty context (`NullContextWrite`), consumes the specified one or two characters and normalizes over the 26 letters and apostrophe. A word boundary uses KenLM's `<sp>` token. This avoids imposing a sentence start on every context. The generated module records the source model and its SHA-256 digest. To regenerate it from the repository root with KenLM installed for 12-gram models, run

```sh
conda activate textslinger
python scripts/extract-letter-models.py ../textslinger-server/assets/lm_dec19_char_large_12gram.kenlm
npm run version:modules
npm test
```

### Hybrid predictor

The QuickClick browser and worker load [the word table](hybrid-words.mjs) only for Hybrid. The standalone entry point imports it up front so `createOneClickEngine()` works synchronously for every layout. Multiple sessions share the table and keep separate timing evidence.

```js
import {createOneClickEngine} from './index.mjs';
const engine = createOneClickEngine({likelyCount: 3, phaseSeed: 23});
```

The [predictor](hybrid.mjs) normalizes each timing row over the 27 characters. All layouts use step 1 for ordinary spelling. Only Spin adds steps 2 and 3 to allow an unannounced restart. Every other layout sets the restart probability to zero. EOW handles **Spell again** explicitly.

1. **Ordinary spelling.** For a prefix of length N, each dictionary word longer than N contributes its frequency times the product of the N letter likelihoods. Sum by the next letter using a prefix tree. The word model starts at 9 to 1 odds against the local trigram. Adjust those odds by the relative support for the clicks under each model. The word calculation conditions on a word longer than N. The character calculation uses the product of successive trigram predictions of the observed clicks. When no dictionary support remains, the trigram supplies the ordinary forecast.
2. **Possible repetitions.** After each click, allocate 5% of the remaining ordinary spelling weight to a new hypothesis that the next press will start another pass. A length L predicts position N modulo L. Its prediction is the normalized product of every previous timing row at that position. The first repeated letter can therefore use the very first press, even for an unknown word. Once a hypothesis starts repeating, it keeps that length across all subsequent passes.
3. **Combining hypotheses.** At each new press, multiply each hypothesis weight by the likelihood of that press under its previous forecast and normalize across hypotheses. Only then update the folded evidence. The weighted average of the new forecasts supplies the local letter scores. With shuffled phases these are the scores in `snapshot.cscores`. With blended phases they supply the local part of the ordinary word-continuation blend.

Spin’s 5% restart prior is an experimental choice for letter ranking. It has no effect on word search scores, the click-delay distribution, or which requests the engine sends for a given set of observations. A commit or Undo clears all pending spelling evidence. Word replies, frames and speed changes add no observations.

During ordinary spelling, Hybrid places the hands immediately after initialization, each Space press, a word selection or Undo. It keeps the most likely letter first and shuffles ranks 2–4, 5–8, 9–16 and 17–27 separately. The shuffle depends on `phaseSeed` and a spelling revision that advances once per input change. Replies, reflows and speed changes preserve the permutation. Direct calls default to seed 0. The browser uses `phaseSeed`, then `seed`, then a random session seed. Snapshots and trial reports expose `phase_seed`.

For Original, Top, Top5, Top6 and Likely, selecting bigram or trigram restores unshuffled placement. All three models use the same word searches, clock speeds and configured click scoring on these layouts.

To regenerate the frequency table from the TextSlinger lowercase unigram ARPA and top 100,000 word list, run the following from the project root.

```sh
conda activate textslinger
python scripts/extract-spin-unigrams.py ../textslinger/assets
npm run version:modules
npm test
```

## End of word

Pass `{eow: true}` to enable the fixed three-prediction layout and its built-in menu. Use this option alone among the ranked layouts, without custom commands. The fourth Enter choice uses `CLOCK_IDS.command`. The engine exposes `snapshot.eow.view` as `typing`, `waiting` or `menu`. On the menu, `letters.clocks` contains the Space actions in stable slots. Use each clock's `active` flag before offering it. A Space selection sets `last_selection.command` to `undo`, `back`, `settings` or `spell-again`. The host opens Settings for `settings`. Only word commits train the timing model.

Both **More** and **End of word** use the word speed for every menu clock. While the menu is open, `letters.period` and `letters.num_divs_time` match the word group. A word speed change retimes both rows. A letter speed change takes effect when the user leaves the menu, even if the next predictions are still loading.

At word boundaries, `snapshot.eow.more_preview` lists the words available through More in menu order. The preview adds no clocks. It is empty while spelling, loading predictions or displaying the menu. The Undo action keeps its command ID when the clock label changes between **Clear spelling** and **Undo “word”**.

Each `predict-words` effect carries an `eowRevision`. Include that value on both replies for the same input. Send the usual `prediction-response` for the mixed list. For a nonempty spelling, also request seven complete words with the same observations and `complete_prior: 1`. Dispatch `{type: 'eow-response', eowRevision, time, data: {best}}` when ready or omit `data` on failure. These responses can arrive in either order. No second search is needed at word boundaries.

EOW uses the shared Hybrid placement during ordinary spelling. Once initialized, the engine keeps the hands rotating through both prediction replies.

Set `letterModel: 'bigram'` for the previous EOW behavior. With either `'bigram'` or `'trigram'`, ordinary spelling waits for the entire mixed response (up to 200 words). After `n` presses, the engine groups distinct continuing words by the letter at zero-based position `n`, sums their retained joint mass and normalizes across letters. Exact-length words contribute no next letter. The estimate includes the committed context and the timing evidence for the whole prefix. For reproducible simulations, cache the full mixed list with its scores, including candidates beyond the visible clocks.

These EOW options and blended Spin use 90% of the continuation estimate and 10% of the selected local letter model. The fallback at a word boundary uses the local word-start distribution. With no usable continuations the fallback supplies the full ranking. These scores only determine which letters receive the most widely spaced phases. The click likelihoods, word rankings and menu search stay independent of the blend.

In EOW with two switches or tap and hold, the browser passes `letterPhase: 'bonaker'` when the URL contains `letterPhase=bonaker`. At `rotateIndex: 2` the engine advances every letter phase by 85 ticks at word start, 80 during spelling or 96 while repeating a spelling, modulo 123 ticks per rotation. Each tick is 40 ms. Switching away from speed 2 restores the standard spacing schedule. Switching back reapplies the offset for the current spelling. The browser experiment report records the requested policy in `letter_phase` and the speed on each action. Menu and prediction phases are unchanged.

The offsets maximize the mean simulated entry rate across five profiles using estimated readiness intervals from Bonaker et al.’s Nomon text-entry data. The logs record first presses and signed offsets. Readiness is inferred between the preceding and selected noon crossings. Users who can acquire the next letter quickly may benefit from the standard schedule.

The independent `wordPhase: 'bonaker'` option (`wordPhase=bonaker` in EOW with two switches or tap and hold) applies at word speed 5, with 91 ticks per turn. With both options enabled, the joint fit uses the same letter offsets as the letter-only fit. It adds a common rotation to each active row of predictions or menu actions. `bonakerWordShifts` in `eow.mjs` lists the frame advances by row, spelling state and active clock count. Counts absent from the tuning data retain the ordinary rotation. Changing word speed keeps the current row moving and applies the appropriate schedule at the next placement. The experiment report records the requested word policy in `word_phase`.

The joint model uses separate letter and word-prediction readiness distributions. The original Nomon logs lack an equivalent EOW menu, so both menu rows use word-prediction timing as a proxy. The main recognition delay counts toward preparation. Menu preparation starts when the menu appears.

If the view changes to `waiting` after an Enter, start a two-second timer and dispatch `{type: 'eow-timeout', eowRevision, time}` if the view is still waiting at expiry. The menu opens when the matching result or timeout arrives. Older revisions and late updates are ignored.

**Spell again** saves the current evidence and resets the prefix. Each press adds its log likelihoods to the saved ones at the same position. Both searches receive only the prefix entered on this pass. The first press beyond the previous length discards all saved evidence and restores the raw likelihoods for every position in the current pass. The engine retains the previous length in `snapshot.eow.repeat_length` for the progress indicator above the letters. Send the effect's distributions unchanged. Undo and word selection clear the saved evidence.

For each position being repeated, the engine ranks all 27 letter clocks by the saved log likelihoods at that position and assigns phases in that order without shuffling. These scores are available in `snapshot.cscores`. Phases update immediately on **Spell again** and each repeated press. Prediction replies leave the rotating letter clocks alone. When the saved positions run out, the local model forecasts the next letter using the combined prefix. On the first extra press, Hybrid immediately recomputes the ranking from the current pass alone and resumes shuffling. With bigram or trigram, the next mixed reply resumes the word-based ranking.

## Spin

Spin defaults to `letterModel: 'hybrid'` and `letterPhase: 'shuffle'`. On initialization and each spelling revision, rank letters by their local probabilities. Keep rank 1 fixed and independently shuffle ranks 2–4, 5–8, 9–16 and 17–27 before assigning the usual spaced phases. After initialization the letter clocks reset at each Space, commit or Undo. Replies only change word clocks. The `cscores` field retains the original local scores.

The permutation depends on `phaseSeed` and `spin.revision`, so frame timing, speed changes and response order cannot change the draw. Direct engine calls default to seed 0. The browser uses the URL's `phaseSeed`, then `seed`, then a random session seed. Snapshots and trial reports expose `letter_phase` and, when shuffling, `phase_seed` as strings. Set `letterPhase: 'blend'` to wait for predictions and use word continuations. Pair it with `letterModel: 'bigram'` for the previous behavior.

Pass `{spin: true}` without other layouts or custom commands. Spin defaults to `rotateIndex: 2`, `wordRotateIndex: 3`, `spinSearch: 'top2-half'`, `spinCompletions: 4` and `spinComplete: 1`. The engine keeps one likelihood vector for each Space press. It sends a batch of `predict-words` effects with a shared `spin.revision`. Return the effect's `spin` object on each `prediction-response`. Each effect has its own `spin.length`.

- Length zero uses the original N observations. For nonempty input, request a mixture with `complete_prior: 0.5` and `nbest: 200`. Return longer words in `prefix` and N-letter words in `best`. For longer words take the autocomplete component, and for exact words take the complete-input component. Add log(2) to the component log mass to remove the 0.5 prior before comparing against shorter lengths. At word start only, request autocomplete with `complete_prior: 0` and `nbest: 200`.
- Each requested shorter length i from 1 through N−1 uses i observations. Fold press j (zero based) into position `j % i` by adding its log likelihoods to that position. Use `complete_prior: 1` and `nbest: 7` with no insertions or deletions and return exact-length words in `best`. When i divides N, these words are complete. Otherwise they compete with the longer completions. Blended letter ranking uses position `N % i` for a partial repeat.

TextSlinger removes a common factor from each event. The product of those factors can differ between the original and folded searches. Pass `data.words.evidence.removed_event_log_scale` as `removedEventLogScale` on each response's data alongside `prefix` and `best`. Spin adds it once to each retained joint log mass before comparing candidates across lengths. Keep the mixed endpoint adjustment described above. Direct engine callers that already supply absolute joint log scores should omit the scale. Each repeat has full weight.

The optional `spinSearch` controls which shorter lengths are requested. The default is `top2-half`. Select `all` to keep every length. For `twice` and `three`, retain lengths that need at most two or three passes, including a partial last pass. Timing-based variants score each proposed length by summing the log mean likelihood over its folded slots and subtracting the same sum for independent presses. They use a uniform letter prior. Rank all shorter lengths first, breaking ties in favor of longer words.

- `top2-half` keeps the two highest scoring lengths plus N/2 and N/3 whenever integral. Each distinct length is requested once, for a maximum of five requests including the mixed search.
- `top2-10` and `top2-16` apply the same rule, then discard lengths needing more than three passes or scoring below −10 or −16 respectively.
- `timing20` keeps all lengths requiring at most three passes and scoring at least −20.

The engine waits for one reply per requested length and ignores stale revisions and duplicate replies. Space supersedes the batch. Enter is ignored until the current batch finishes. At a word boundary clocks 0–3 show next words. During spelling `spinCompletions` clocks starting at 0 show completions, followed by `spinComplete` clocks for complete words. Both counts accept 1–4. The default split places completions at clocks 0–3 and a complete word at clock 4. Missing candidates leave empty slots. Undo clears the pending presses or removes the last committed word. Neither the literal nor the command clock is active.

## Restore after a word deletion

Use `snapshot.undo_hint.label` to draw the action, for example **Undo “Coffee”**, **Undo spelling**, or **Clear spelling** in the EOW menu. The hint is null when there is no Undo target. The logical action stays `Undo` in trial data.

Undo is available only while there is a pending spelling, a saved EOW pass or a committed word. On an empty keyboard the remaining choices share the full turn. The Undo ID stays reserved, so use each clock's `active` flag to determine visibility. If there are no predictions or commands, the Enter group can be empty. Historical `letterModel: 'replay'` traces keep their original clock spacing.

When Undo deletes a committed word, the next word-start response makes `snapshot.restore_id` available on every layout. Check for a defined ID because 0 is valid. Spin also retains `snapshot.spin.restore_id`. Select the clock through the usual Enter event. Its engine label contains the exact deleted text. The browser adds **↶** in Original or **Restore “…”** elsewhere, and records the choice as `kind: 'restore'` in the active menu.

A case-insensitive match in the visible predictions keeps its clock. Otherwise the engine reserves space within the word-start limit, respecting the per-letter cap in Original and Top. The EOW display moves the displaced choice into More and removes duplicate copies of the deleted word. Go back preserves the offer. Restore has no effect on the mixed search scores, letter model or text preview.

A new letter or commit clears the offer. Undo during an unfinished spelling, including an EOW repeat, clears the spelling without creating a new offer. A subsequent word deletion replaces the previous offer. Restore uses the usual word refresh and trains the click model as a word commit.

## Events and results

`dispatch(event)` returns `{snapshot, effects}` synchronously. `getSnapshot()` returns the current snapshot without changing state. Returned objects and response data are detached from internal state. Dispatch `initialize` once; create another instance to restart. Time values are finite seconds from a consistent host time base. The engine never reads the time itself.

| Event `type` | Additional fields | Behavior |
| --- | --- | --- |
| `initialize` | `time` | Emits one word request. |
| `prediction-response` | `data: {prefix: [{text, logprob}], best: [{text, logprob}]}`, `time` | Deduplicates/ranks predictions; on readiness, assigns word clocks and rephases letters. |
| `frame` | `group: 'letters'` or `'words'`, `time` | Advances that group by one phase bin and updates its last-frame timestamp. For replay only, an optional positive integer `ticks` combines consecutive frames of the same group. Use the last frame’s time and do not combine frames across a press or other change to the clocks. |
| `space` | `time`, optional `pressFrame` | Appends a letter-likelihood row and requests predictions, or selects an action in an EOW menu. Ignored before readiness. |
| `enter` | `time`, optional `pressFrame` | Chooses the nearest active word clock, commits or undoes, clears observations, and requests predictions. Ignored until the current word predictions are ready. |
| `speed-change` | `index`, optional `group` | Defaults to `letters` and resets letter phases and period when typing. With `group: 'words'`, sets the word period, rounds the first active choice in each affected row to the nearest new phase and spaces the rest evenly. Both EOW menu rows follow the word period. Predictions and pending input are preserved. |
| `idle` | none | Offers the configured idle command until the next Space or Enter. With alternating focus the browser sends it when the first unpressed word window ends and letters regain focus. With two switches or tap and hold it sends it after 10 seconds of inactivity. |
| `word-clock-reflow` | none | Rebuilds word placement and resets active word phases; the browser sends this on resize. |

The browser sends separate letter and word frame events with separate timestamp readings, matching the original callbacks. A stalled callback advances one bin, regardless of elapsed time. Click likelihood uses the current phase plus time since that group's last frame. A simulator must therefore generate frame events as well as clicks; sending a late click alone does not advance the clocks.

In tap and hold mode (`switches=1&mode=hold`), the browser saves the snapshot and time when Space goes down. Both clock groups continue to advance. A tap dispatches `space` on release with the saved `letters` group as `pressFrame`. A hold dispatches `enter` at the threshold with the saved `words` group. Both use the keydown time for `time`. The engine uses that frame for likelihoods, selection and click calibration while keeping the current animation state. The host must discard a hold if the word choices were unavailable at keydown or have changed since then.

Effects are data, not automatically executed operations:

```js
{type: 'predict-words', wordRevision: 6, left: 'we like ', numBest: 10, numPrefix: 25,
 distribs: [{distrib: [{text: 'a', logProb: -2.1}, /* 26 more */]}],
 config: 'nomon'}
```

`prediction-transport.mjs` maps these effects to TextSlinger WebSocket requests or the selected legacy HTTP endpoints. It delivers response events back to `Keyboard`, which supplies timestamps and dispatches them. URLs and HTTP stay outside the engine. Predictors provide likelihoods with the existing field names: `logProb` for characters/observations and `logprob` for word candidates.

Original, Top, Top5, Top6 and Likely include `wordRevision` on each request. Copy it to the corresponding `prediction-response` event. Superseded and duplicate tagged replies are ignored. Untagged replies remain supported for synchronous callers that guarantee ordering. EOW and Spin retain their own revision fields.

## Snapshot contract

Only offer Enter when `word_response_complete` is true and `valid_word_indices` is nonempty. While waiting, the snapshot can retain the old arrangement for drawing greyed clocks. Space can still add letters. Trial reports count zero selectable Enter clocks during that wait and omit ignored presses.

- `layout_revision`: increments when word placement is rebuilt; renderers use it to avoid resetting widgets on incomplete responses.
- `ready`, `rotate_index`, `typed`, `typed_versions`: readiness, current speed index, committed left context, and Undo history.
- `observations` contains log likelihoods in alphabet order. Spin includes the uniform component described above. `formatted_observations` holds the same rows in service format.
- `words_by_letter`, `best_words`, `literal_word`, `top_word`, `valid_word_indices`, `undo_hint`: the displayed prediction arrangement. This arrangement updates on responses/reflows, not automatically on every click.
- `letters`, `words`: null before readiness; afterward each contains `period`, `num_divs_time`, `latest_time`, `phases`, and `clocks`. Each clock has `{id, label, active, phase, angle}`; angle is in radians. Pixel positions and sizes belong to the renderer.
- `delay_model`: null before readiness; afterward includes `mu`, `sigma2`, `n_samples`, learning constants, and the last rollback snapshot.
- `letter_model` records the active local model.
- `cscores`, `press_seq`, `phased_seq`, `word_response_complete`, `last_selection`: parity/debug information. `last_selection` is null or `{id, location}`, where location is relative click time in seconds; it persists until another Enter selection.

The default placement uses prefix clocks 0–80 (`letterIndex * 3 + slot`) and BEST clocks 81–83. The literal clock is 84 and Undo is 85 in every layout. `CLOCK_IDS` exports the BEST base, literal, and Undo IDs. Selection ties retain the first clock in `valid_word_indices`.

Pass one of these mutually exclusive options to `createOneClickEngine` to rank exact-length BEST words and longer prefix completions together.

- `{likelyCount: 4}` uses clocks 0–3 at sentence start, mid-word and after a commit or Undo. The count accepts integers 1–18. The fastest rotation has 21 phases, leaving three for the literal, Undo and Settings. The browser defaults to three for `?layout=likely`.
- `{top5: true}` uses clocks 0–4 throughout.
- `{top6: true}` uses clocks 0–2 with no observations and clocks 0–5 once the first letter is entered. After a commit or Undo, the next prediction response uses the three-word limit again.

The engine compares `logprob` before any group limits, uses the optional service `rank` to break ties and keeps the highest-scoring spelling of each case-insensitive word. It ignores the per-letter cap. Only available predictions get clocks. The literal is a separate choice once observations exist. Read active predictions from `words.clocks` in rank order. `words_by_letter` is empty, `top_word` is the leading prediction and `best_words` contains only displayed whole words with their actual `clock_id`.

Snapshots describe logical phase angles. Existing canvas widgets may retain their previous hand drawing until the next frame, just as before extraction. Do not mutate snapshots expecting to change a session; use events. Snapshot serialization is for inspection/transport, not checkpoint restoration. Predictor input is expected to follow the existing service contract; malformed/non-finite service probabilities have not acquired a new recovery policy in this refactor.

## Preserved behavior and boundaries

- With default placement, word clocks are ordered by alphabet slot, then BEST, literal, and Undo. Word candidates are deduplicated case-insensitively with the first occurrence kept before sorting.
- Midword Undo discards the spelling and preserves timing calibration. Each between-word Undo removes the last text commit and restores its prior mean, variance and sample count. The private history stays aligned with committed words through repeated Undo and Restore. A Restore trains the model with its own click. Historical `letterModel: 'replay'` sessions retain their original single checkpoint.
- During ordinary spelling, EOW with bigram or trigram and Spin with blended phases wait for the main word predictions before placing letters. All default layouts update letter clocks at each press.
- Browser audio, focus/intro handling, fonts, widgets, and timers remain outside the engine. Old inference/LM files remain for legacy/reference purposes but are no longer imported by the active OneClick page. Unrelated tutorial code and the Python simulator are unchanged.

## Verification and provenance

From the repository root:

```sh
npm test
npm run example:engine
npm install
npx playwright install chromium
npm run test:browser
```

Node tests require no npm installation. Browser tests use Playwright and fixed intercepted HTTP responses against the actual page, with an isolated local HTTP server. They never depend on a live LM. For installed Chrome, use `QUICKCLICK_BROWSER_CHANNEL=chrome npm run test:browser`. `QUICKCLICK_SCREENSHOT=/absolute/path.png` saves the final browser view. `QUICKCLICK_PLAYWRIGHT` optionally selects an already installed Playwright module.

The test reference folder freezes the original source, with SHA-256 hashes in `tests/engine/fixtures/source-manifest.json`. The checkout was a downloaded archive; the upstream commit is unknown. Baselines use fixed synthetic service responses and controlled timestamps, not recordings claimed to originate from the live service. The reference harness invokes original methods with drawing/network stubs and never imports the extracted engine. Reproduce fixtures with `npm run baseline:capture`; do not update them from new engine output to hide a parity failure.

For historical traces only, the engine option `letterModel: 'replay'` restores the recorded character requests, `character-response` events, `transition_matrix` snapshot and original readiness rules. Replay requires a host supplying recorded responses. The browser accepts Hybrid, bigram and trigram on every QuickClick layout. Local runs ignore any character responses from old simulation scripts. Original parity checks also set `useClickOffset: false` because the traces predate Enter compensation. It requires exact IDs, phases, ordering, strings, and structural fields. Floating-point likelihoods and model values permit absolute error up to `1e-10`. Separate tests verify default-enabled compensation for late and early presses, the three-commit threshold, Undo, rollback, and uncompensated learning samples. The tests also cover startup response ordering, delayed callbacks, wraparound, reflows, all selectable clock categories, both Undo modes, model learning, ties, detached snapshots, independent sessions, and importing without host dependencies.

Live-service availability and response quality are outside these deterministic tests. The Python/Node bridge is available as a standalone component. Simulator migration, new predictors, and behavior fixes remain separate follow-up work.

## Python–Node worker

`worker.mjs` is a Node-only JSON-lines adapter around this module. It is not imported by the browser and does not change the engine API or algorithm. The Python client lives in the sibling `Nomon-Simulation/OneClick_Bridge` package; its README contains the complete protocol and lifecycle contract.

Start the worker with Node 22+:

```sh
node js/oneclick/engine/worker.mjs
```

Send one UTF-8 JSON object per line on stdin:

```json
{"id":1,"op":"open","protocolVersion":1,"config":{}}
{"id":2,"op":"dispatch","event":{"type":"initialize","time":0}}
{"id":3,"op":"snapshot"}
{"id":4,"op":"close"}
```

Each response echoes `id`, with `ok: true` and `result`, or `ok: false` and an error `{code, message}`. Opening creates an engine without initializing it; `dispatch` returns `{snapshot, effects}` unchanged, `snapshot` returns current state, and `close` acknowledges `{closed:true}` then exits. The worker also exits at EOF. Request IDs must increase. Only one engine is owned by each worker.

The open result contains metadata with protocol version, Node version, resolved engine path, and a SHA-256 of sorted `.mjs` names and file contents in this directory (including the worker). Keep the checkout stable during a session. No Git checkout or network access occurs.

All numeric values must be finite. A non-finite engine result is an explicit error, never a silent JSON null. Any protocol or engine error ends the session because a failed event might already have changed state. stdout is reserved for protocol output; diagnostics use stderr. The Python host is responsible for timeouts, prediction effects, simulated time, and worker cleanup. `npm test` includes worker protocol tests in addition to the original engine parity suite.
