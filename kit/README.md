# Parts for Nomon prototypes

| File | What it does |
| --- | --- |
| `words.mjs` | Guesses words from press timings in the browser, from the engine's list of 100,000 words. A guess takes a few milliseconds and needs no server. It knows how common each word is but not what came before it, unless `expect()` tells it which words are likely next. |
| `context.mjs` | Asks the lab's TextSlinger server which words are likely next. The server answers only pages at addresses on its list, so this works on the published site and not on `localhost`. |
| `timing.mjs` | When each clock reaches noon, how late a person usually presses, and what a press says about which clock was meant. |
| `typer.mjs` | A typing session: letter clocks, word clocks, undo, and learning from the words that were chosen. A press that comes before the first word clock's noon is for the first word. Undoing a word also takes back what it taught, as in QuickClick. It draws nothing. |
| `clock.mjs`, `kit.css` | Drawing. Blue is for letters, green for words and orange for noon, as in QuickClick. |
| `switches.mjs` | One or two switches: Space and Enter, or touches on parts of the page. It uses the time the browser gives each press, which drawing doesn't delay. |
| `front.mjs`, `front.css` | The lists of keyboards and of games. |
| `menu.mjs` | Menus with a clock on each choice, so that one switch can reach everything on a page. `RestMenu` comes up when nobody has pressed for 12 seconds. |
| `record.mjs` | Keeps the recording of presses in the browser, one database entry for each. |
| `recordings.mjs` | Reads recordings, and says how late each press was for the clock it was for. |
| `chance.mjs` | Random choices that are the same for everyone on the same day. |
| `simulate.mjs` | Simulated typists, to compare ways of placing the clocks. |

## Where the clocks start

QuickClick places likely letters as far apart as it can. The likeliest letter starts half a turn from noon, however sure the guess is. `orders.soonest` brings the likeliest letters to noon first, starting a short time after the press, with an unlikely letter between each two likely ones.

That short time, the lead, is different for each person. A clock that comes too soon costs a full turn, so the lead rises by 0.09 seconds when someone has to let the wanted clock pass once, and falls by 0.01 seconds when they catch it. With those two steps, a person ends up missing about one clock in ten.

`node kit/simulate.mjs` compares the two placements with simulated typists who press a little early or late and need some time to find each clock. In December 2026, at QuickClick's default letter speed for Spin (4.92 seconds a turn):

| Time to find a clock | Spread of the presses | As in QuickClick | Likely letters first |
| ---: | ---: | ---: | ---: |
| 0.5 s | 0.12 s | 7.1 words a minute, 0.9% wrong | 8.1 words a minute, 0.8% wrong |
| 0.9 s | 0.12 s | 6.2 words a minute, 0.9% wrong | 6.8 words a minute, 0.8% wrong |
| 0.5 s | 0.20 s | 5.7 words a minute, 1.9% wrong | 6.2 words a minute, 2.7% wrong |
| 0.9 s | 0.20 s | 5.0 words a minute, 1.9% wrong | 5.2 words a minute, 2.7% wrong |

Each number is the average of ten runs of 400 words. The typists undo a wrong word and spell it again, up to three spellings in all, which is the rule in the lab's simulator (`scripts/word-policy.mjs`). One detail is simpler here: a press that misses always writes a word, and never lands on Undo by accident. The script also prints the results without corrections. There, likely letters first is 8 to 16% faster in these four conditions and gets more words wrong, 13.7% against 10.3% with the wider spread.

The advantage depends on accurate presses. When the clocks turn in 3 seconds, likely letters first is 23% faster for the most accurate typists and no faster for the least accurate, who also take 0.9 seconds to find a clock.

The simulated typists never lose their place when the clocks change order. Whether people gain as much is an open question.

## One switch or two

A long press for words, which is Owen McGirr's idea, is about as fast in simulation as a second switch: 8.2 words a minute in the first row of that table, and 6.7 in the second. A long press takes time, but its word clocks start when it does, so the likeliest word is always 0.7 seconds away. The simulation lets go of the switch as accurately as it presses. The Noon game measures whether people do.

We also simulated a design with no long press, in which the likely words reach noon first in each turn, 0.45 seconds apart, and then the letters, 0.16 seconds apart. It was slower and got more words wrong in every condition, so we didn't build it. With guesses from the context, 0.5 seconds to find a clock and a spread of 0.12 seconds, it had 11.1 words a minute and 5.9% wrong, and the long press had 14.9 and 0.6%, both without corrections. A letter pressed a little early or late writes a word, and thirty clocks take longer to go around.

## Room for delete

The word clocks reach noon in order, and Undo is last. If the clocks were spread evenly over a turn, Undo's hand would start just before noon or just after it, and a quick press could land on it. So a turn of the word clocks is longer by the lead. With one switch that makes 4.34 seconds in place of 3.64. Every clock still reaches noon for the first time as soon as it would without the extra time, and only the second time around comes later.

In simulation that costs nothing with one switch. With two it costs about 0.1 words a minute with the word list, and up to 0.5 with guesses from the context, because then the clock that someone wants is often the first one, and it can come before they have found it.

## Likely letters in a row

When the next few letters are very likely, their clocks could reach noon one after another, so that someone can press for all of them in a rhythm. We simulated that with one switch: up to four letters of the likeliest word, 0.3 to 0.6 seconds apart, which stay on their way for as long as each press is the expected one.

It doesn't help a keyboard that offers words. If the likeliest word is the right one, it is already on offer, and one press for it is quicker than spelling the rest. A press for the next clock in a row happened for 1% of letters or fewer, and typing was up to 1.6 words a minute slower, because the row makes the other letters wait. This test and the next one used word clocks that turned in 3.64 seconds.

It can help if every letter has to be spelled and the guesses are good. With TextSlinger's guesses and no corrections, about three letters in ten came from a row:

| Time to find a clock | No row | 0.45 s apart, none missed | 0.45 s apart, one in ten missed |
| ---: | ---: | ---: | ---: |
| 0.5 s | 7.8 words a minute | 8.3 | 7.7 |
| 0.9 s | 5.8 words a minute | 6.6 | 6.1 |

A missed clock costs a full turn. So a row suits people who take longer to find a clock and rarely miss one that they expect. In Opening lines, letters in a row measure the gap that a person can follow.

## Guesses from the context

With `?guesses=textslinger`, the keyboard asks the server once a word, at the start of the word. It sends the last 200 characters of the text and nothing about the presses. The browser still does the guessing: 90% of the chance goes to the words the server expects, and the whole word list shares the rest. If the server doesn't answer, the page says so and typing goes on with the word list.

An answer took 0.19 seconds in the median and 0.25 seconds at the 95th percentile. The clocks of a new word move to their places for the context only if the answer comes within half a second, because after that someone may be reading them.

We asked the server about each of the 179 words in 24 everyday sentences written for this test, and had the simulated typists type them. The clocks turned in 4.92 seconds, the presses had a spread of 0.12 seconds, and the typists corrected their words as above. Each number is the average of ten runs.

| Time to find a clock | Placement | Word list | TextSlinger |
| ---: | --- | ---: | ---: |
| 0.5 s | As in QuickClick | 7.1 words a minute, 0.1% wrong | 11.7 words a minute, none wrong |
| 0.5 s | Likely letters first | 8.0 words a minute, 0.4% wrong | 13.9 words a minute, none wrong |
| 0.5 s | Likely letters first, one switch | 8.0 words a minute, 0.4% wrong | 14.8 words a minute, none wrong |
| 0.9 s | As in QuickClick | 6.2 words a minute, 0.1% wrong | 10.1 words a minute, none wrong |
| 0.9 s | Likely letters first | 6.6 words a minute, 0.4% wrong | 11.1 words a minute, none wrong |
| 0.9 s | Likely letters first, one switch | 6.5 words a minute, 0.4% wrong | 11.4 words a minute, none wrong |

A word took 1.8 presses with the server and 2.9 without. These sentences are short and ordinary, which suits a language model, and no person has been timed.

## The recording format

One JSON object a line. Times are in seconds. `late_s` is how far a clock was from noon when the press came: negative before noon, positive after. For letters it is a list in the order of the alphabet, with the apostrophe last and `null` for letters that weren't on screen.

| `type` | Written by | Fields |
| --- | --- | --- |
| `session` | all | `prototype`, `began`, and the settings |
| `letter` | keyboard, lines | `at`, `period_s`, `late_s`, `chances` (how likely each letter was before the press), `lead_s`. In lines also `word` and `wanted`, the letter the person was asked for. |
| `word` | keyboard | `at`, `period_s`, `offered`, `late_s` for each, `chosen`, and `pressed_s`, how long the switch was down |
| `double` | keyboard | A double tap: `at`, and `gap_s` from the first press to the second. The first one is also in the recording as a letter. |
| `word`, `clear`, `result` | lines | A finished word, a cleared one, and a finished line, with the number of presses |
| `choice` | lines | A press for a word: `at`, `period_s`, `word`, which is the one the person was asked for, `offered`, `late_s` for each, `chosen`, and `pressed_s`, how long the switch was down |
| `noon` | noon | `at`, `action` (`press` or `release`), `period_s`, `late_s` |
| `hop` | hop | `at`, `period_s`, `late_s` for each pad, `chosen`, and which pads had `flies` |
| `row` | lines, with letters in a row | `at`, `word`, `letters`, which are the ones in the row, `gap_s` between them, `period_s`, `presses_s` from the first letter's noon, and `spelled`, how many letters it added to the word |

Every Nomon needs to know how people's presses fall around noon to guess well. `aimed` in `recordings.mjs` takes that from a recording. In `lines` and `noon` the page asks for a clock. In the keyboard, the word that someone chooses says what the presses before it were for, and if they undo the word, its presses are left out. `hop`, and letters in a row, don't say which clock a press was for, so `aimed` skips them.

`node kit/simulate.mjs person.jsonl` compares the designs for one person. The simulated typists press as early and late as the person did for letters and in the Noon game. The time to find a clock isn't in a recording, so the table shows two.
