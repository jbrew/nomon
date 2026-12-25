# Nomon-One-Click

## Run locally

From this directory:

```sh
python3 -m http.server 8000 --bind 127.0.0.1
```

Open [the OneClick keyboard](http://127.0.0.1:8000/html/oneclick.html). The browser uses the shared JavaScript engine directly; Node is not needed to use the page. QuickClick opens a WebSocket to `wss://textslinger.imagineville.org:8443/api/v1/ws` and uses the `subword` model for word predictions. Open [QuickClick with ngram](http://127.0.0.1:8000/html/oneclick.html?model=ngram) to switch models, or [QuickClick with the legacy API](http://127.0.0.1:8000/html/oneclick.html?api=legacy) for comparison. These parameters also work at the PHP site root.

Every QuickClick layout and predictive row-column scanning (RCS) use a beam of 8 and a limit of 320 active hypotheses for every TextSlinger word search. These settings control how many alternatives the search explores. The candidate limit (`nbest`) controls how many results the server returns.

Outside Spin, the main word request uses the current word’s click likelihoods, a 0.5 mixture, up to 200 candidates and zero insertion and deletion probabilities. In the default layout, exact-length words appear in Finish the word and longer words appear under the next letter. Committing or undoing refreshes predictions for the resulting text.

Set `?words=2` or `?words=3` to allow that many predictions in each letter box. The default is one, including when the value is invalid. The keyboard displays the top three eligible completions across the grid. In multi-word mode, each displayed completion has its own Enter clock to the right of the letter clock, or below it in narrow boxes. Combine options with `&`, for example `?model=ngram&words=2`. Experiment reports record the setting in `words_per_letter`.

Open [the top prediction layout](http://127.0.0.1:8000/html/oneclick.html?layout=top) with `?layout=top`. Enter selects a completion, a whole word, or the literal spelling under **As typed** above the three rows of letter clocks. This layout allows all three completions to share the same next letter by default. Add `&words=1` or `&words=2` to limit them.

Top5, Top6 and Likely rank completions and whole words together using the same 0.5 mixture as the other layouts.

| Layout | Before the first letter | After one or more letters |
| --- | --- | --- |
| [`?layout=top5`](http://127.0.0.1:8000/html/oneclick.html?layout=top5) | Up to five next words | Up to five predictions plus the literal spelling |
| [`?layout=top6`](http://127.0.0.1:8000/html/oneclick.html?layout=top6) | Up to three next words | Up to six predictions plus the literal spelling |
| [`?layout=likely&words=4`](http://127.0.0.1:8000/html/oneclick.html?layout=likely&words=4) | Four next words | Four predictions plus the literal spelling |

For **Likely**, `words` sets the total number of predictions from sentence start through every word, including after a commit or Undo. Choose an integer from 1 to 18. [`?layout=likely`](http://127.0.0.1:8000/html/oneclick.html?layout=likely) shows three predictions when `words` is omitted or invalid. Top5 and Top6 ignore `words`.

The highest-scoring distinct words appear in descending order, left to right and then down the rows by default. All predictions can share the same next letter. If the predictor returns fewer eligible words than requested, the keyboard shows all available choices. After the first letter press, **As typed** shows the quoted literal spelling separately, even when it matches a prediction.

Experiment reports set `words_per_letter` to `null` for all three ranked layouts. The `likely_count` field records the configured total for Likely and is `null` for other layouts. Each action's `enter_clocks` lists the actual choices, including controls.

### Predictions on the left

Add `&predictionPosition=left` to Top, Top5, Top6, Likely, EOW or Spin. Try [Spin with tap and hold](http://127.0.0.1:8000/html/oneclick.html?layout=spin&switches=1&mode=hold&predictionPosition=left) or [EOW with two switches](http://127.0.0.1:8000/html/oneclick.html?layout=eow&predictionPosition=left). The option works with all switch modes. Omit it or use `predictionPosition=top` to return to the default. Original keeps its predictions in the letter boxes.

Read predictions from top to bottom. Likely uses a second column for lists longer than nine choices, counting the quoted spelling. The letter grid stays fixed as choices change. In the EOW menu, word choices appear on the left and actions on the right. Placement leaves prediction ranking, clock speeds and selection timing unchanged. Human trial reports record `prediction_position` as `left`, `top` or `inline`.

### Switches and Undo

In two-switch mode, the blue **Space** and green **Enter** headings match the default clock colors. Original shows both headings above its mixed grid. The other layouts show each heading above its group. With one switch you can [alternate focus or use taps and holds](#using-space-as-the-only-switch).

While QuickClick is updating predictions, you can keep spelling. Word choices are unavailable until the current predictions arrive. Any old choices still visible turn grey immediately. QuickClick ignores Enter during this wait and discards replies for earlier input. A held Enter key cannot select the next word automatically.

At a word boundary, **Undo “coffee”** removes the committed word *coffee*. During spelling, **Undo spelling** clears the unfinished word and keeps earlier words. EOW calls this action **Clear spelling** and also clears saved spelling passes. All layouts hide Undo when there is nothing to remove. Deleting the only word leaves **Restore** available and hides Undo. A hidden clock takes no share of the timing cycle.

During continuous typing, `top6` and `top` each offer up to three Enter clocks on an empty keyboard, four at subsequent word starts and eight mid-word. `top6` can use all six prediction slots for either kind of prediction, while `top` reserves three slots for each kind.

In Top, Top5, Top6 and Likely, **Undo** stays in the lower right. In two-switch mode, **Settings** appears below it after 10 seconds without a switch press. Press Enter when its clock reaches noon to open Settings. Your partial word and predictions are preserved. The next Space or Enter press dismisses the Settings clock, and leaving Settings restarts the timer. While hidden, the clock takes no share of the Enter timing cycle.

### Restoring a deleted word

QuickClick learns your click timing when you select a word. Each word you undo also reverses its timing update, even if you undo several words in succession. Clearing an unfinished spelling leaves the learned timing unchanged. Selecting Restore trains the model with the new press.

When Undo removes a committed word, QuickClick offers it again in a word prediction slot. Select that clock to put the word back. For example, Original shows **↶ coffee** in the **C** box. The other layouts show **Restore “coffee”**. Choose it like any other prediction with Enter, a hold, or a press during word focus.

If the word is already in the main predictions, it keeps its position. Otherwise QuickClick uses a spare prediction slot or makes room within the layout’s limit.

| Layout | Where the deleted word goes |
| --- | --- |
| Original and Top | If the first letter already has its maximum number of predictions, replace the lowest-ranked one for that letter. Otherwise, replace the lowest-ranked completion overall when all three slots are full. |
| Top5, Top6 and Likely | Use the last available word-start slot. The limits are five, three and the configured count, respectively. |
| EOW | Use one of the three main slots. The displaced prediction moves to the front of More. Its preview and menu both exclude the restored word. |
| Spin | Use the fourth slot. |

Starting a spelling or selecting another word dismisses Restore. Another deletion offers the latest word removed. Clearing unfinished spelling never offers Restore. It needs no extra recognition request.

### Letter clock placement

All QuickClick layouts default to Local Hybrid (`letterModel=hybrid`). It combines a local list of 100,000 words and their probabilities with the timing of your letter presses. A character trigram helps with unfamiliar spellings.

During ordinary spelling, all layouts immediately place the letter hands after each letter press, word selection or Undo. The most likely letter keeps the first phase. The rest shuffle within probability ranks 2–4, 5–8, 9–16 and 17–27. The hands keep rotating when word predictions arrive.

Only Spin considers where you might have started spelling the word again. After `catc`, for instance, the three-letter interpretation uses your earlier press for **a** to predict the next letter. Original, Top, Top5, Top6 and Likely treat all pending presses as one spelling. EOW does the same until you select **Spell again**. During a repeat, EOW places the letters in the order suggested by your earlier presses at each position, without shuffling.

To restore the previous letter placement in Original, Top, Top5, Top6 or Likely, add `letterModel=bigram` to the URL. For example, compare [Likely with Hybrid](https://quickclick.imagineville.org/?layout=likely&words=3) and [Likely with bigram](https://quickclick.imagineville.org/?layout=likely&words=3&letterModel=bigram). Bigram uses the last press and `letterModel=trigram` uses the last two. Both options work on every layout and skip the word list. The letter model controls clock placement independently of the word predictor selected with `model` or `api`. Experiment reports record the choice in `letter_model`.

To inspect Spin’s predictions, open [Spin with letter ranks](https://quickclick.imagineville.org/?layout=spin&letterRanks=1). After each letter press, badges **1**, **2** and **3** mark the most likely next letters in probability order before shuffling. They update on the next letter press and clear on word selection or Undo. With `letterPhase=blend`, the badges wait for the new word predictions. Omit `letterRanks=1` to hide them.

Spin defaults to `letterPhase=shuffle`. Set `letterPhase=blend` in Spin or choose `letterModel=bigram` or `letterModel=trigram` in EOW to wait for word predictions during ordinary spelling. These options rank letters using 90% word continuations and 10% local probabilities. With no usable continuation the local model supplies the whole ranking.

Each browser session that shuffles letters gets a fresh seed. To reproduce the permutations, specify `phaseSeed` in the URL. If omitted, QuickClick uses `seed` when supplied. Experiment reports record the shuffle seed in `phase_seed`.

See [local letter models](js/oneclick/engine/README.md#local-letter-models) for how we handle uncertain presses and extract the tables from KenLM.

### Letter click scoring

Use `uniformWeight` on any QuickClick layout in every switch mode. For example, [Likely with 1% uniform weight](https://quickclick.imagineville.org/?layout=likely&words=3&uniformWeight=0.01) scores each letter press with 99% of the learned Gaussian timing model and 1% uniform probability over the rotation. This limits the effect of a very early or late press. It applies before combining repeated spellings. Enter and menu selections are unchanged.

Use a fraction from 0 to 1. Zero uses Gaussian timing alone. At 1, all letters receive equal likelihood. Missing, empty or invalid values use the layout default, 0.01 for Spin and 0 elsewhere. Try [Spin with Gaussian scoring](https://quickclick.imagineville.org/?layout=spin&uniformWeight=0) or [EOW with 1% uniform weight](https://quickclick.imagineville.org/?layout=eow&uniformWeight=0.01).

Reports record the effective value in `uniform_weight`. Spin also keeps `spin_uniform_weight` and accepts the previous `spinUniformWeight` option when `uniformWeight` is absent.

### Spin

After deployment, open [QuickClick Spin](https://quickclick.imagineville.org/?layout=spin). The default letter speed is 2 and the default word speed is 3. Press Space at noon for each letter and Enter at noon to choose a word. If you finish spelling without seeing your word, start spelling from the first letter again. Choose your word as soon as it appears.

At a word boundary, Spin has four word slots. During spelling, it shows up to four completions and one complete word. Use `spinCompletions` and `spinComplete` to change those counts independently from 1 to 4. The word-start row always has four slots. Spin ignores `words`.

Each pass adds evidence to the preceding ones. For example, after `catca`, **cat** can appear as a completion. After `catcat` or `catcatcat`, it can appear as a complete word. Repeated spellings compete at full weight. **Undo** clears all pending passes or removes the last committed word at a word boundary. It only appears when there is something to undo. Spin has no literal or Settings clock.

The default `spinSearch=top2-half` sends at most five parallel requests per letter press. The mixed search uses the original spelling with equal autocomplete and complete-input priors and requests up to 200 candidates. For N presses, Spin also searches the two shorter word lengths that best fit the press timings, plus N/2 and N/3 when integral. For each distinct shorter length, Spin combines all presses and requests up to seven complete words. Use `spinSearch=all` to search every length or `spinSearch=three` for all lengths consistent with up to three passes. See the [engine guide](js/oneclick/engine/README.md#spin) for the other options.

At word start Spin makes a single autocomplete request for up to 200 words. It displays the predictions together. The latency display measures the wait for the whole set. During a search you can keep spelling. QuickClick ignores Enter until the new choices appear.

### End of word

Open [EOW at speeds 2 and 5](https://quickclick.imagineville.org/?layout=eow&letterSpeed=2&wordSpeed=5) after deployment. Use Space for letters and Enter for the three most likely words. The fourth Enter clock opens a menu. This layout ignores `words`.

**Letter speed** (`letterSpeed`) controls the 27 letter clocks. **Word & menu speed** (`wordSpeed`) controls the predictions, More, End of word and every clock in either menu, including the Space actions. At speeds 2 and 5, letters take 4.92 seconds per turn and all other clocks on these screens take 3.64 seconds per turn. Leaving the menu restores the current letter speed immediately.

In two-switch mode, the **Enter** and **Space** labels appear above their respective clock groups on both the keyboard and the menu. By default, Space clocks are blue and Enter clocks are green. A thin outline separates the moving dot from the orange target at noon. The **Letters** heading shows progress during respelling.

At a word boundary, the list beside **More** previews up to four additional predictions in menu order. Select **More** to choose one of them.

[EOW](https://quickclick.imagineville.org/?layout=eow) uses Local Hybrid to place the letter hands as soon as you press Space. TextSlinger still uses the sentence and your presses to predict words. To try [the previous EOW letter placement](https://quickclick.imagineville.org/?layout=eow&letterModel=bigram), add `letterModel=bigram`.

To try the experimental [Bonaker letter timing at speeds 2 and 5](https://quickclick.imagineville.org/?layout=eow&switches=2&letterSpeed=2&wordSpeed=5&letterPhase=bonaker) after deployment, add `letterPhase=bonaker` to EOW at letter speed 2 with two switches or tap and hold. This gives the most likely letter more time to reach noon. All letter hands move together, keeping their relative spacing. The first noon crossing for the highest-ranked letter is 3.98 seconds after placement at word start, 4.18 seconds during spelling and 3.54 seconds during **Spell again**. You can press on any crossing. Other letter speeds, alternating focus and URLs without this option retain the original phases.

For [combined Bonaker timing](https://quickclick.imagineville.org/?layout=eow&switches=2&letterSpeed=2&wordSpeed=5&letterPhase=bonaker&wordPhase=bonaker), also add `wordPhase=bonaker`. At word speed 5 this shifts the Enter clocks and both menu rows in EOW with two switches or tap and hold. Each row keeps the spacing between its clocks. You can use either option independently. The combined schedule assumes menu choices take about as long to prepare as word predictions. The standard layout remains the default.

| Menu | Enter selects | Space selects |
| --- | --- | --- |
| **More** before typing | Next-word predictions ranked 4–7 | Undo if available, Go back, Settings |
| **End of word** after typing | Up to three additional complete words and the quoted literal in the fourth slot | Undo, Go back, Settings, Spell again |

**Go back** and **Settings** preserve the spelling. Settings is always in the menu and never appears on idle. The Undo clock reads **Clear spelling** to discard the current spelling and any saved pass. At a word boundary it names the word it will remove, for example **Undo “on”**.

Choose **Spell again** if you pressed once for each intended letter and want to give QuickClick more timing information. Start again with the first letter. Before each repeated press, QuickClick uses your timing at that position on the previous pass to spread the most likely letter clocks apart. The letters stay in place and keep their usual speed. Word predictions can update without interrupting the rotation.

After each press, QuickClick adds the letter log likelihoods from the two passes at that position and applies the language model once to the prefix spelled so far. You can select a prediction at any time.

If you type more letters than on the previous pass, the two spellings may be out of alignment. On the first extra press, QuickClick discards the entire previous pass and uses only the new spelling for predictions and the quoted literal. If you know you skipped or inserted a letter, use **Undo** to start fresh.

Each letter starts two TextSlinger searches in parallel. The main search requests up to 200 mixed candidates. The End of word menu requests up to seven complete words. The menu excludes the three main predictions and any duplicate of the literal, then fills spare slots with exact-length words from the main response. After selecting End of word, the keyboard waits up to two seconds for any outstanding complete search. On failure or timeout it uses the available mixed results. The legacy API uses only its existing exact-length list. A late reply cannot move an open menu's clocks.

With alternating focus, word choices have focus first inside the menu when available. In human experiment reports, menu openings record `menu_wait_ms` and `menu_source`. Menu selections record the Space actions in `space_clocks` and their rotation period in `space_period_s`. Each TextSlinger word request records its `lane`, search settings (`word_config`) and candidate limit (`nbest`).

### Setting letter and word clock speeds

Use [Likely with three predictions at speeds 2 and 5](http://127.0.0.1:8000/html/oneclick.html?layout=likely&words=3&switches=2&letterSpeed=2&wordSpeed=5) to try the two-switch experiment settings. Space selects letters (4.92 seconds per rotation). Enter selects predictions, the literal, Undo or Settings (3.64 seconds per rotation).

All layouts accept `letterSpeed` and `wordSpeed` in every switch mode. Use integers from 1 to 20. Higher values turn faster. The toolbar always shows both speeds. Omitted or invalid speeds fall back independently to 2 for letters and 3 for words in Spin, or 5 for both in other layouts.

The toolbar updates the URL as you adjust each speed. In Settings, select **Done** to keep the changes or rest for 20 seconds to cancel. Human trials record the starting speeds as `initial_speed_index` and `initial_word_speed_index`, and each action records `speed_index` and `word_speed_index`.

### Using Space as the only switch

#### Tap and hold

Add `switches=1&mode=hold` to any QuickClick layout. Try [Spin](http://127.0.0.1:8000/html/oneclick.html?layout=spin&switches=1&mode=hold) or [EOW](http://127.0.0.1:8000/html/oneclick.html?layout=eow&switches=1&mode=hold). Press and release Space once to dismiss the welcome screen.

Both groups keep turning. **Start every press at noon.** QuickClick scores the clock positions at the start of the press, even if the hands move past noon before the action registers.

- **Tap** Space for a letter or an EOW menu action. Release before the threshold to make the selection.
- **Hold** Space for a word or any other Enter clock. The choice registers at **400 ms** by default. Release when **Hold** flashes. Releasing or continuing to hold adds no extra press.
- In EOW, hold for **More** or **End of word**, then tap for an action or hold for a word. In layouts with an idle Settings clock, hold for **Settings** after ten seconds of rest. Inside Settings, tap to change an option and hold for **Done**.

Set `holdMs` to a positive whole number of milliseconds, for example `holdMs=250` or `holdMs=600`. Rotation counts have no effect in this mode. Physical Enter and key repeats are ignored. Losing focus cancels a pending press. If predictions are grey at the start of a hold, wait for the new choices and hold again.

Human trials record `switches: 1`, `switch_mode: "hold"` and `hold_ms`. Each action records the logical `key`, `physical_key: "space"`, `key_down_ms` and `at_ms` (when the action registered). The `gesture` object contains `type` and `duration_ms`. A hold's duration is null until release.

#### Alternating focus

Add `switches=1` to any layout. Try [Likely with three predictions](http://127.0.0.1:8000/html/oneclick.html?layout=likely&switches=1) or [Original with two predictions per letter](http://127.0.0.1:8000/html/oneclick.html?words=2&switches=1). The same setting works with `layout=top`, `layout=top5` and `layout=top6`. Omitting `switches` or using `switches=2` keeps the usual Space and Enter controls.

1. Press Space to dismiss the welcome screen. The letter clocks are active first. Press Space at noon to enter a letter and restart the letter timer.
2. Wait for the **orange targets** to move to the word clocks. You can now select a prediction, **As typed** or **Undo**. The targets show which group receives Space, even while the clocks fade.
3. After a prediction or **As typed**, focus stays on words. While the next menu loads, the targets turn grey and Space is ignored. Each new menu gets a full word window, so you can select consecutive words.
4. Wait through a word window to resume spelling. Undo returns to letters immediately. Enter and key repeats are ignored in single-switch mode.

##### Timing the two groups

Each group gets 1½ rotations of focus by default. Spin starts at speeds 2 and 3. Other layouts start both groups at speed 5 (5.48 seconds of focus each). Over the active group's last quarter-turn, its clocks fade toward grey as the other group's clocks brighten. The noon targets switch instantly when Space changes groups. Both groups keep turning at their own speeds. For windows shorter than a quarter-turn, the fade lasts the whole window. The keyboard keeps old predictions grey until the new ones arrive.

| URL parameter | Default | Effect |
| --- | ---: | --- |
| `letterSpeed` | 2 in Spin, otherwise 5 | Letter clock speed, from 1 to 20 |
| `wordSpeed` | 3 in Spin, otherwise 5 | Speed of predictions, literal, Undo, Settings entry and all EOW menu clocks, from 1 to 20 |
| `letterRotations` | 1.5 | Number of letter turns before switching to words |
| `wordRotations` | 1.5 | Number of word turns before switching back to letters |

Higher speeds give shorter rotations. Each rotation count accepts positive decimals. The shared `rotations` parameter still supplies both counts unless overridden for an individual group. Invalid settings fall back independently. The timer counts visible frames, rounding fractional turns up to the next frame. A window shorter than one rotation may end before every choice reaches noon.

Try [Likely with faster words and extra time for letters](http://127.0.0.1:8000/html/oneclick.html?layout=likely&switches=1&letterSpeed=5&wordSpeed=10&letterRotations=1.5&wordRotations=1). The letter window lasts 137 frames (5.48 seconds) and the word window lasts 56 frames (2.24 seconds) at the normal 40 ms frame interval.

##### Opening Settings with Space

In EOW, open **More** or **End of word** and select **Settings** when the action clocks are active. Spin has no Settings clock. In the other layouts with Settings, let a full word window pass without pressing Space. When focus returns to letters, **Settings** appears in grey even if Undo is hidden. The keyboard redistributes the word clocks while they are inactive. The next time the word targets turn orange, press Space at noon on Settings. It stays available on subsequent word windows until you press Space.

If the prediction service returns no words and there is nothing to undo, focus stays on letters. Layouts with an idle Settings clock offer it after 10 seconds without a press.

From the start of letter focus at the default speeds, Settings appears after about 10.96 seconds and becomes selectable after about 16.44 seconds. After a word commit, those times are about 5.48 and 10.96 seconds from the arrival of the new predictions.

In Bloom, use Space to change either speed or adjust either rotation count in quarter turns. Sample clocks show the new speeds and the rotation cards show the resulting focus durations. The adjustment clocks always run at speed 3. Select **Done** to save the settings in the URL or rest for 20 seconds to cancel. Both paths resume letter entry. You can also adjust either speed directly in the toolbar.

Human trials with alternating focus record `switches`, `initial_speed_index` (letters), `initial_word_speed_index`, `letter_rotations` and `word_rotations`. The shared `rotations` field is null when the two starting counts differ. Each press records `physical_key`, `focus`, `speed_index` (letters), `word_speed_index` and both current rotation counts. The `key` field retains its logical meaning for analysis, with `space` for letter actions and `enter` for word actions. The automated phrase driver still assumes two switches.

### Prediction server

Apache serves the keyboard at `https://quickclick.imagineville.org/`. The browser connects directly to TextSlinger for predictions. In the JSON configuration passed to `textslinger-server` with `--config`, add `"https://quickclick.imagineville.org"` to the top-level `allowed_origins` list, preserve any existing entries, and restart the prediction service. To use the local keyboard against that same service, also add `"http://127.0.0.1:8000"`.

For a different prediction server, set `DEFAULT_SERVER` in [the TextSlinger transport](js/oneclick/textslinger-transport.mjs) to its HTTP(S) origin. The bundled [PredictionClient](js/oneclick/vendor/textslinger/client.mjs) comes from textslinger-server’s `textslinger_server/web/client.js`.

### Predictive row-column scanning (RCS)

Open [RCS with three predictions](http://127.0.0.1:8000/html/rowcol.html?words=3) from an origin allowed by the prediction server above. Use the **Predictions** menu or set `?words=1` through `?words=7`. The default is seven, including when the setting is invalid. Changing the menu updates the URL, keeps the typed text and restarts the scan with fresh predictions. Only the top row changes size. The letter and editing keys stay in place.

Press **Space** once to select the highlighted row and again to select an item in it. Holding the switch does not repeat a selection. RCS skips unfilled prediction cells. Choosing a word replaces the current prefix and appends a space. Undo restores the prefix.

RCS uses QuickClick's TextSlinger WebSocket service with the subword model by default. Add `&model=ngram` for the n-gram model. The header shows the selected model and the mean and maximum round-trip times in milliseconds for accepted word predictions since page load. Failed and superseded requests are excluded.

The scanner sends the typed text as fixed context for autocomplete, including any incomplete word. It uses the same 8/320 search settings as QuickClick. It requests up to the selected number of words on startup, after each selection and when the count changes. Scanning waits for the current response. A persistent connection error on a development machine may mean its exact origin is missing from `allowed_origins`.

## Measuring a reference phrase

Open [experiment setup](https://quickclick.imagineville.org/?experiment=1), select a predictor and enter a reference phrase. Press Space to dismiss the usual introduction. Transcribe the reference with the keyboard, commit the final word, then choose **Finish and download** for a JSON record. Each trial starts on a fresh page with empty text and a fresh timing calibration. Reloading discards the in-memory trial.

For automation, launch `html/oneclick.html?experiment=1&reference=cat+dog&phrase_id=p01&seed=7`. Append `&model=ngram` or `&api=legacy` for the other conditions. The reference is lowercased, surrounding whitespace is trimmed and runs of whitespace become one space. Letters and apostrophes are supported. The optional phrase ID and seed pair runs. All layouts use the seed for shuffling unless you supply `phaseSeed`. The driver generates the timing noise. Reference text appears in the launch URL. Reports stay in the browser until exported.

The page exposes these methods on `window.quickClickExperiment` in a trial:

- `state()` returns a copy of the current keyboard snapshot, including clock phases, active choices, committed text, pending observations and `word_response_complete`. A driver can aim Space and Enter at the actual clocks. Wait for readiness and dismiss the introduction before counting task presses.
- `report()` returns an in-progress record. Each accepted task press has a timestamp, speed and resulting committed text. Enter records the selected clock and label, including Undo. Space records the per-letter timing evidence in keyboard alphabet order.
- `finish()` freezes and returns the final record. The download button saves the same record. Finish after the last word is committed and its refresh arrives to include that request's latency. Outstanding requests at finish are marked `pending`; uncommitted letters are reported separately.

The report includes individual prediction attempts with operation, action number (0 for initialization), status and browser round-trip latency in milliseconds. WebSocket retries share the revision and have separate attempt numbers. Connection messages and time to keyboard readiness are recorded separately. The word-latency summary includes accepted post-startup word replies and reports count, mean, median, nearest-rank p95 and maximum. Superseded, failed and pending requests remain in the trace.

Keystroke savings is `100 × (1 − presses / baseline_presses)`. Every task Space or Enter counts, including Undo. The literal baseline is one press per letter or apostrophe plus one word-selection press per reference word. CER and WER are edit distances divided by reference character and word counts respectively. Scoring removes one automatically appended final space from committed text. For corpus results, sum the counts before computing rates and pool individual latencies for percentiles.

### Enter clocks in trial reports

Version 2 reports record the actual active menu immediately before every task Space and Enter. Each action includes `pending_letters_before`, `enter_clock_count` and `enter_clocks` in engine order. Each clock has its ID, label, kind and current hand phase in ticks. The kinds are `next_word`, `completion`, `whole_word`, `literal`, `undo`, `restore` and `command` (Settings). A Restore clock records the plain deleted word as its label. Two clocks with the same label still count separately. The action also records `enter_period_s`, `enter_ticks_per_turn` and `enter_frame_age_s` for timing analysis. Check `had_current_predictions` when analyzing human presses during an outstanding request.

Simulated actions also record the zero-based `word_index`, `attempt`, intended clock ID (`intended_id`), `jitter_ms` and `clock_seconds` since the previous press or simulation start. The driver captures the same pre-press state itself when the deployed page still uses version 1. The browser's human reports have no simulated durations and leave the time-weighted mean null.

### Simulating word retries

After installing Playwright and Chromium (see below), run one phrase against the deployed experiment page:

```sh
node scripts/simulate-phrase.mjs --reference "cat dog" --model subword --retries 2 > trial.json
```

The driver waits for each word response and selects the reference word as soon as it appears. A matching prediction takes priority (`target-prediction`). If only **As typed** matches, the driver aims Enter at that clock immediately (`target-literal`), even when a different whole word is available or the retry budget is zero. Both selections use the usual clock timing and Enter noise.

The default allows **three spelling attempts per word**. A pass starts with its first letter. Choosing a prediction at word start uses zero attempts. Set `--retries N` to allow up to N additional passes, including zero. When the full spelling has no match, the driver clears it with Undo, uses Spell again in EOW, or continues from the first letter in Spin.

If the driver selects a wrong word while another pass is available, it tries to undo that word. If it selects another word while aiming for Undo, it keeps pressing Undo until it removes all the extra words. Each correction costs a separately timed press with fresh noise.

An accidental deletion of a previous word triggers a timed Restore before the driver resumes the current target, even when the two words are identical. If the driver misses Restore and the clock disappears, it tries to re-enter the deleted word with its own spelling budget. The `restoring` field identifies these presses.

After the last allowed pass, the driver keeps the word it selects and moves on using the actual committed text. When the target is unavailable it aims for the best whole word or the literal. Spin can fall back to a completion. If the final press clears the spelling without committing a word, the report records an omission.

New trials identify this behavior with `simulation.retry_policy` set to `letter-bearing-passes`. The selection policy remains `prediction-then-literal`. Keep earlier trials separate when comparing retry policies.

The JSON includes the retry limit, each word’s spelling attempts, retries and successful Undo count, the selected word and how it was chosen. Every Undo, repeated letter and final selection counts as a press. Use `--noise-sd-ms 80 --seed 7` to apply Gaussian timing noise with an 80 ms standard deviation to both letter and Enter presses, including Undo. The default is 0 ms. Override either clock separately with `--noise-ms` for letters or `--enter-noise-ms` for Enter. For example, `--noise-sd-ms 80 --enter-noise-ms 0` keeps Enter precise. Each retry gets fresh offsets paired across conditions by reference position and attempt.

The report records the intended and selected clock and the sampled jitter for each Enter. The driver advances clock frames synthetically and measures actual API latency. Use `--url` to point the driver at a local experiment page.

### Houston Likely rerun with both models at 0 ms

The paired runner collects fresh subword and n-gram trials using the same 348 COMM2 phrases and seeds as Houston 4. Each model gets 2,958 reference words per prediction count. Both use Bloom, speed 5, zero added timing noise on Space and Enter, and up to one planned retry per word. The simulator selects a matching prediction first and a matching **As typed** spelling before Undo. The runner checks the model, selection policy, menus and actual Enter choices on new and saved trials.

Choose one range before starting. Each range has its own results directory and counterbalanced order. The models run consecutively at each count, with each model first for 174 phrases. Counts 1–5 follow Houston 4's order. Counts 1–6 use six rotations so that each count occurs in every position 58 times.

| Prediction counts | Trials for both models | Estimated time on one Houston runner |
| --- | ---: | ---: |
| 1–5 (default) | 3,480 | About 16 hours |
| 1–6 | 4,176 | About 19 hours |

Houston 4 took 7 h 32 min for subword alone. The estimates use the recorded Houston browser and request times, first-attempt presses to exclude obsolete retries, and a local pilot with 24 n-gram trials spanning phrases of 3–14 words and four subword trials at six predictions. The n-gram timings on Houston remain uncertain. The runner updates its estimate every 24 trials.

#### Run on Houston

Use Python 3.9+, Node 22+ and Playwright Chromium. From the directory containing the archive, set `MAX=5` for the original range or `MAX=6` to include the sixth prediction.

```sh
conda activate textslinger-server
tar -xzf quickclick-houston-likely-models-0-r1.tar.gz
cd quickclick-houston-likely-models-0-r1
npm ci
MAX=5
python3 scripts/run-houston-likely-models.py --max-predictions "$MAX" --smoke
```

The smoke test uses “i love a sale”, a phrase affected by the old literal rule. Its outputs go into a separate directory ending in `-smoke`. If Chromium is missing, run `npx playwright install chromium` and repeat the test. After `1/1 complete comparisons`, start the full experiment.

```sh
nohup python3 scripts/run-houston-likely-models.py --max-predictions "$MAX" >> experiment.log 2>&1 < /dev/null &
tail -f experiment.log
```

After an interruption, set `MAX` to the same value and repeat the launch command to validate and skip saved trials. To rebuild reports while stopped, use `python3 scripts/run-houston-likely-models.py --max-predictions "$MAX" --report-only`. After `348/348 complete comparisons`, collect the full results.

```sh
python3 -m zipfile -c "houston-likely-models-1-${MAX}.zip" "test-results/houston-likely-models-1-${MAX}-0-r1"
```

#### Read the paired reports

Only phrases complete for both models at every count enter the reports. All saved trials remain in `raw/`.

- `summary.csv` lists the two models in consecutive rows for each count. `model-differences.csv` gives n-gram minus subword at the same count. Percentage differences use percentage points.
- The `subword/` and `ngram/` directories each contain `summary.csv`, `trials.csv`, `press-clocks.csv`, `differences.csv` for all pairs of counts, and `marginal.csv` for adjacent counts. The six-count run includes the 5→6 gain.

### Houston Likely comparison with n-gram at 0 ms

This run repeats Houston 4 with the TextSlinger n-gram model. It uses the same 348 COMM2 phrases, seeds and counterbalanced order for Likely with one through five predictions. That gives 1,740 trials and 2,958 reference words per setting. The runner selects `model=ngram` automatically, as in [Likely with three predictions](https://quickclick.imagineville.org/?layout=likely&words=3&model=ngram).

Space and Enter both have 0 ms added timing noise. The simulator uses Bloom, speed 5 and at most one planned Undo retry per word. It takes a matching prediction first, then a matching **As typed** spelling before considering Undo. Each new or resumed trial must report the n-gram model and this selection policy.

#### Run on Houston

Use Python 3.9+, Node 22+ and Playwright Chromium. The archive includes the phrase list. Run these commands from the directory containing the archive.

```sh
conda activate textslinger-server
tar -xzf quickclick-houston-likely-ngram-0-r1.tar.gz
cd quickclick-houston-likely-ngram-0-r1
npm ci
python3 scripts/run-houston-likely-ngram.py --smoke
```

If Chromium is missing, run `npx playwright install chromium` and repeat the smoke test. It runs one phrase at all five counts in a separate directory ending in `-smoke`. After `1/1 complete comparisons`, start the full run.

```sh
nohup python3 scripts/run-houston-likely-ngram.py >> experiment.log 2>&1 < /dev/null &
tail -f experiment.log
```

After an interruption, repeat the launch command to validate and skip completed trials. Reports refresh every 24 trials and on exit. They include only phrases completed at all five counts. To rebuild reports while stopped, run `python3 scripts/run-houston-likely-ngram.py --report-only`. Once the log shows `348/348 complete comparisons`, collect the results.

```sh
python3 -m zipfile -c houston-likely-ngram-0-r1.zip test-results/houston-likely-ngram-0-r1
```

#### Read the results

- `summary.csv` reports keystroke savings, word errors, estimated WPM and literal selections per setting. `trials.csv` breaks these down by phrase.
- `marginal.csv` measures the letters and presses saved by each additional prediction. `differences.csv` compares all ten pairs of counts.
- `press-clocks.csv` records the displayed Enter clocks, target rank and timing for each press. The JSON files in `raw/` contain the full traces.

For a comparison with the corrected Houston 4 subword results, use `first_attempt_ks_pct` to exclude retries. Only two Houston 4 trials were rerun with the corrected literal rule. The remaining traces include retries that affect total presses and estimated WPM.

### Houston Likely comparison at 0 ms

How many Space presses does each additional prediction save? Run each of the 348 Houston COMM2 phrases once at each of [one](https://quickclick.imagineville.org/?layout=likely&words=1), [two](https://quickclick.imagineville.org/?layout=likely&words=2), [three](https://quickclick.imagineville.org/?layout=likely&words=3), [four](https://quickclick.imagineville.org/?layout=likely&words=4) and [five](https://quickclick.imagineville.org/?layout=likely&words=5) predictions. This gives 1,740 fresh trials with 2,958 reference words per condition. The original Houston block supplies only the phrase IDs, texts and seeds.

Both Space and Enter have **0 ms added timing noise**. The simulator waits for the target clock and applies its usual learned delay. It selects a matching prediction first, then a matching **As typed** spelling before considering Undo. The experiment uses TextSlinger subword, Bloom, speed 5 and up to one planned retry per word. It measures utility with precise timing and excludes human visual search time.

With N predictions, Likely normally has N Enter clocks on an empty keyboard, N + 1 at later word starts (predictions plus Undo) and N + 2 after a letter (also the literal). Earlier runs included Undo even on an empty keyboard. The runner checks the actual menus, count setting, both noise levels, zero jitter and intended Enter choices. All five versions of each phrase run consecutively. A ten-phrase Williams design balances order. Over 348 phrases, each count appears in each position 69 or 70 times and each ordered transition within a phrase occurs 69 or 70 times.

#### Run on Houston

Allow **about eight hours** on one sequential runner. Houston 4 took 7 h 32 min for 1,740 trials with the earlier selection policy. The revised run uses a separate results directory.

Use Python 3.9+, Node 22+ and Playwright Chromium. The bundle includes the phrase list. From a source checkout, prepare the inputs once with `python3 scripts/run-houston-likely.py --prepare test-results/houston.zip`.

```sh
conda activate textslinger-server
tar -xzf quickclick-houston-likely-0-r1-literal.tar.gz
cd quickclick-houston-likely-0-r1-literal
npm ci
python3 scripts/run-houston-likely.py --smoke
```

Install Chromium with `npx playwright install chromium` if needed. The smoke run uses a separate directory. After it prints `1/1 complete comparisons`, start the full experiment.

```sh
nohup python3 scripts/run-houston-likely.py >> experiment.log 2>&1 < /dev/null &
tail -f experiment.log
```

Restart with the same command to validate and skip completed trials. Reports refresh every 24 trials and on exit using only phrases with all five counts. Use `python3 scripts/run-houston-likely.py --report-only` while stopped to rebuild the reports. After `348/348 complete comparisons`, collect the results.

```sh
python3 -m zipfile -c houston-likely-0-r1-literal.zip test-results/houston-likely-0-r1-literal
```

#### Read the results

- Start with `marginal.csv`. For 1→2, 2→3, 3→4 and 4→5 it pairs the same phrase and reference word across counts. It reports how many words needed fewer, equal or more letters before the first Enter. Positive `first_attempt_letters_saved` and `first_attempt_ks_gain_pp` mean fewer letter presses, excluding retries. The `presses_saved` and `ks_gain_pp` columns include all presses and retries. Both gains use the literal baseline of one press per letter and one Enter per word.
- `summary.csv` pools counts and times, and `trials.csv` gives one row per phrase and setting. Compare keystroke savings, WER and estimated WPM together. The first-attempt percentages measure targets predicted before typing any letters (`target_at_start_pct`), by the first Enter (`target_at_enter_pct`), or at rank N when selected (`last_rank_use_pct`). A target appearing at rank N after its final letter can save zero letters. Use the marginal comparisons to measure actual benefit.
- `press-clocks.csv` gives the requested count, actual predictions, total Enter clocks, clock time and one-based target rank for every press. A blank rank means the target was absent from the predictions. The `short_menus` column in the summaries counts presses with fewer than N predictions. Check `raw/` for the full labels and clock phases.
- `differences.csv` includes all ten paired conditions, higher count minus lower count. Rate differences use percentage points. Estimated WPM counts output characters in groups of five, including internal spaces, divided by simulated selection time plus prediction waits between presses. Clock-only WPM excludes those waits.

### Houston entry-rate comparison at 160 ms

This experiment runs 348 COMM2 phrases on each of four layouts at [QuickClick](https://quickclick.imagineville.org/). All 1,392 trials are fresh. Only the phrases and seeds come from the original Houston run.

| Condition | Query | Word predictions |
| --- | --- | --- |
| Original 1 | `?words=1` | Up to one completion per letter box |
| Original 2 | `?words=2` | Up to two completions per letter box |
| Top | `?layout=top&words=3` | Up to three completions and three whole words |
| Top6 | `?layout=top6` | Up to three next words at word start, then six jointly ranked predictions |

All four use TextSlinger subword, Bloom, speed 5, 160 ms Gaussian timing noise on both Space and Enter, and one planned Undo retry per word. The same word, attempt and press share the same timing error across conditions. Each phrase runs on all four layouts consecutively. Across each block of four phrases, each condition appears in every position and follows each other condition once.

Use Python 3.9+, Node 22+ and Playwright Chromium on Linux or macOS. The Houston archive includes the phrase list. From a source checkout, first generate the list from the original archive with `python3 scripts/run-houston-entry.py --prepare test-results/houston.zip`.

```sh
conda activate textslinger-server
tar -xzf quickclick-houston-entry-clocks-160-r1.tar.gz
cd quickclick-houston-entry-clocks-160-r1
npm ci
python3 scripts/run-houston-entry.py --smoke
```

If needed, install the browser with `npx playwright install chromium`. The smoke test runs one phrase in a separate directory. After it prints `1/1 complete comparisons`, launch the full run. Allow about seven hours based on the last Houston run.

```sh
nohup python3 scripts/run-houston-entry.py >> experiment.log 2>&1 < /dev/null &
tail -f experiment.log
```

Restart with the same command after an interruption. The runner validates and skips each saved trial. Browser failures allow up to ten launch attempts, separate from the simulated Undo budget. Reports refresh every 24 trials and on exit, using only phrases with all four results. To rebuild them while stopped, use `python3 scripts/run-houston-entry.py --report-only`.

Results in `test-results/houston-entry-160-r1/` include `summary.csv` for pooled rates, `trials.csv` for individual phrases, `press-clocks.csv` for the pre-press counts and durations, `differences.csv` for all six pairwise comparisons (condition minus baseline), and `raw/` for browser traces. After `348/348 complete comparisons`, collect the results with the following command.

```sh
python3 -m zipfile -c houston-entry-clocks.zip test-results/houston-entry-160-r1
```

#### Interpreting clock counts

Plot `wer_pct` against any of the following columns in `trials.csv`. These measures are also in each JSON report under `summary.enter_clocks`. They include word choices, Undo, literal spelling and Settings whenever offered.

- `mean_time` weights the pre-press count by simulated clock seconds, including the wait before the first press. Prediction waits and the final refresh contribute no time.
- `mean_display` gives equal weight to each pre-press menu, including repeated attempts.
- `mean_enter` averages the counts at Enter presses alone. `enter_presses` gives the denominator for this mean, `midword_share` and `share_eight_at_enter`. The two shares are fractions for Enter presses after at least one letter and those with exactly eight active choices.

The summary pools the underlying seconds or presses across phrases. Join `press-clocks.csv` to `trials.csv` by condition and phrase ID. Its one-based action and word numbers correspond to the JSON action list and reference words. The raw actions include the ordered labels, IDs, kinds and phases. Older traces remain readable. Missing clock data is excluded from the press file and leaves affected trial and aggregate means unavailable.

#### Interpreting entry rates

- `clock_s` measures simulated time from `simulation.clock_start_s` to the final Enter's `engine_time_s`, including the wait for the first press, Undo and repeated attempts. The simulator freezes clock time while awaiting predictions.
- `prediction_wait_s` adds real time from each press to the accepted word reply, including any reconnect delay. Startup and the refresh after the last Enter are excluded. The API latency columns still cover every accepted post-startup word request, including the final refresh.
- `estimated_wpm` is 12 times total output characters divided by total `entry_s` (clock time plus prediction waits). `clock_only_wpm` uses only the clock time. Both count five characters per word, include internal spaces and omit the automatic final space. The runner pools counts and times before dividing.

These are optimistic simulated rates. The driver instantly identifies the target clock and adds no reading, visual search or decision time. Actual output includes mistakes, so compare WPM alongside word error rate and keystroke savings. Browser execution time includes automation overhead and does not measure typing time.

### Houston layout comparison at 160 ms

Run `scripts/run-houston-layouts.py` to compare the deployed `top` and `top5` layouts with the original Houston `inline` trials. The archive includes the baseline and simulator. From a source checkout, prepare the baseline once with `python3 scripts/run-houston-layouts.py --prepare test-results/houston.zip`.

Use Python 3.9+, Node 22+ and Playwright on Linux or macOS. After extracting the archive, run the smoke test from its directory. The runner uses Houston's existing Chromium installation. If Chromium is missing, run `npx playwright install chromium`.

```sh
conda activate textslinger-server
npm ci
python3 scripts/run-houston-layouts.py --smoke
```

The smoke test uses one phrase on both layouts and saves its files separately in `test-results/houston-layouts-160-r1-smoke/`. After it reports one complete comparison, start the full experiment.

```sh
nohup python3 scripts/run-houston-layouts.py >> experiment.log 2>&1 < /dev/null &
tail -f experiment.log
```

The runner replays 348 COMM2 phrases on each layout, for 696 new trials. Each phrase uses the original seed, TextSlinger subword, Bloom at speed 5, 160 ms Gaussian timing noise on Space and Enter, and one planned Undo retry per word. The two layouts run consecutively for each phrase with alternating order. The archived inline baseline and `top` both use `words=3`. The `top5` layout takes the five highest-scoring predictions together and has no per-letter limit. Both new layouts offer the literal spelling separately. A mistimed Settings selection costs a press to open and one to exit, followed by another selection attempt with fresh jitter.

Restart with the same command after an interruption. Each trial is saved independently. The runner validates saved trials, retries browser failures up to ten total attempts and reports only phrases with both layouts complete. Reports refresh every 24 trials and on exit. To rebuild them while stopped, run `python3 scripts/run-houston-layouts.py --report-only`.

Results are in `test-results/houston-layouts-160-r1/`.

- `summary.csv` pools presses and errors across matched phrases and latency across accepted post-startup word requests for each layout.
- `differences.csv` gives top minus inline, top5 minus inline and top5 minus top. Rate differences use percentage points. Positive KS and negative error differences indicate improvements.
- `trials.csv` contains one row per phrase and layout. Join by phrase ID and seed.
- `raw/` contains the two new browser reports per phrase, including request timings and clock selections.

For the full run, each summary row should have 348 phrases. To collect the results, run `python3 -m zip -c houston-layouts-160-r1.zip test-results/houston-layouts-160-r1`. The historical baseline was collected at a different time, so network and server conditions may affect latency comparisons. The simulator measures selection outcomes, not visual search effort.

### Comparing the top layout with Houston's inline results

Use Python 3.9+, Node 22+ and Playwright on Linux or macOS. From a checkout, build the compact baseline once with `python3 scripts/run-houston-top.py --prepare test-results/houston.zip`. The Houston top bundle already includes it.

```sh
conda activate textslinger-server
npm ci
python3 scripts/run-houston-top.py --smoke
nohup python3 scripts/run-houston-top.py >> experiment.log 2>&1 < /dev/null &
tail -f experiment.log
```

The runner defaults to Houston's existing Playwright Chromium installation. If necessary, install it with `npx playwright install chromium`. The smoke test runs one phrase at both noise levels in a separate directory. The full run replays 348 phrases at 80 and 160 ms noise on both keys (696 trials). It uses subword, one planned Undo retry per word and the top layout’s default of three completions per next letter. This allows all three completions to share a next letter. The comparison uses only matching inline trials with the same settings, order, phrases and seeds.

If Enter opens Settings, the simulator presses Enter to close it and tries the same selection with fresh jitter. This costs two extra presses without using an Undo. The website records the opening press. The simulator adds the exit press to the total and records it in `simulation.settings_exits`.

Restart with the same command to validate and skip saved trials. The runner retries browser failures up to ten total attempts per trial. Under `test-results/houston-top-r1-w3/`, `raw/` contains each top trial, `trials.csv` pairs individual results and `summary.csv` pools counts and request times by condition. CSV files refresh every 24 trials and on completion. Use `--report-only` while stopped to rebuild them. Deltas are top minus inline, with rates in percentage points. Smoke output goes to `test-results/houston-top-r1-w3-smoke/`.

This replay measures simulated selections. The original Houston runs of `top` and `top5` used an always-visible Settings clock. Runs on the updated site use the 10-second delay, so keep their results separate from earlier runs. It cannot measure visual search time or user preference. Differences in latency may reflect network or server changes between runs.

## Updating browser modules

After editing JavaScript loaded by QuickClick or RCS, run `npm run version:modules` and commit both generated HTML changes with the JavaScript. The command follows relative imports, re-exports and literal dynamic imports from each page's entry point. It derives one version from the contents of both module trees, including shared TextSlinger code. No build step is required to serve the checked-in pages.

Deploy changed JavaScript first, then `html/oneclick.html` and `html/rowcol.html`. Keep query strings in the CDN cache key and serve the HTML fresh. Each imported file has its own cache entry, so refreshing just the page URL can leave old dependencies in use.

`npm test` checks the generated URLs without writing files. `npm run test:browser` checks that Chrome requests exactly the versioned modules for each keyboard, including QuickClick's experiment mode.

## Shared algorithm module

See [the engine API and architecture](js/oneclick/engine/README.md) for browser/Node imports, events, snapshots, preserved behavior, and future simulator integration.

```sh
npm test                 # deterministic parity/unit tests, no installation needed
npm run example:engine   # run a click/prediction example in Node
```

For the real-browser smoke test, install the development dependency and browser:

```sh
npm install
npx playwright install chromium
npm run test:browser
```

The smoke test uses fixed prediction responses; it works independently of the remote language-model services.

The engine also has a [Node JSON-lines worker](js/oneclick/engine/README.md#pythonnode-worker) for the Python client in the sibling simulator repository. The worker uses the same engine module and is included in `npm test`; it is not part of the browser runtime.
