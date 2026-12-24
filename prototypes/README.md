# Nomon prototypes

[jamiebrew.com/nomon](https://jamiebrew.com/nomon/) lists Nomon keyboards that you can try in a browser, whoever made them and wherever they are hosted. [Games](https://jamiebrew.com/nomon/games/) are on a separate page, and [About](https://jamiebrew.com/nomon/about/) says who made the keyboards. All three pages are made from [`prototypes.json`](../prototypes.json).

This repo is a fork of [Nomon-Quick-Click](https://github.com/nbonaker/Nomon-Quick-Click). Its `main` branch is Keith Vertanen's `keith/textslinger-websocket` branch with these additions: `index.html`, `prototypes.json`, `about/`, `games/`, `kit/`, `pictures/`, `presses/`, `prototypes/`, `try/` and `tests/zoo/`. We don't edit the other files here, so that new work on that branch can be merged without conflicts.

## Add a prototype

First check whether it is a variant of something on the list. A different layout, number of switches or order of the clocks is a setting of the prototype it belongs to, and not a new entry.

There are three ways to say where a new prototype is.

1. If it is on another website, give the address in `address`, and `try/?name=<id>` in `open`. The page `try/` shows it in a frame with its settings above it.
2. If it is a branch of Nomon-Quick-Click that nobody hosts, do the same, and give the branch's commit in `branch` with a folder name. The site includes a copy of that commit at `branches/<folder>/`. The copy changes only when someone changes the commit, so people who test it know which version they used.
3. If it is a small page, put it in `prototypes/<name>/`. It can use anything in `kit/` and in `js/oneclick/engine/`. There is no build step.

| Field | What it is |
| --- | --- |
| `id` | Its name in addresses, and the name of its picture in `pictures/` |
| `name` | The name on the list |
| `kind` | `keyboard` or `game` |
| `open` | The page that the list links to |
| `source` | Where the code is |
| `by` | Optional. The people who made it, for the About page. |
| `description` | Optional. Jamie writes these. |
| `address`, `settings`, `branch` | Only for keyboards shown in `try/` |

A setting has an `id`, a `name` and `options`. The first option is the usual one. Each option has a `value` and a `name`, and either a `query` that is added to the keyboard's address or an `address` that replaces it. QuickClick's group clocks replace it, because they are in Owen McGirr's branch. That branch has only the original layout, so the page turns the layout setting off.

Then take the picture and run the checks. The picture script needs Playwright and `cwebp`.

```sh
node scripts/build-site.mjs
node scripts/pictures.mjs <id>
node --test tests/zoo/*.test.mjs
```

A push to `main` publishes the site.

## What is here

`keyboard/` works with one switch or two. With two, Space is for letters and Enter is for words. With one, a short press is a letter. A long press starts the word clocks, and letting go at noon picks a word, which is Owen McGirr's idea. The word clocks stand still until then, so you can see where each hand will start. In both, the clocks of the likeliest next letters reach noon first. `?order=spread` places them as QuickClick does, to compare. `?guesses=textslinger` guesses from the words before, with the lab's server, which receives the text. It is off until someone chooses it.

Delete is the last word clock. Its hand starts well past noon, and letting go too soon always means the first word. The first version put delete's hand just before noon at the start, so someone who was quick to take the first word could delete the last one. The price is that deleting takes most of a turn. `?double=0.3`, `0.5` or `0.8` turns on a faster way: two short presses within that many seconds clear the spelling, or delete the last word if nothing is spelled. We don't know how fast people can or want to press twice, so there are three lengths to try, and the recordings include the time between the presses. The first letter clock reaches noon at least 0.15 seconds after a double tap could end, so that nobody who presses for two letters deletes by mistake.

`noon/` is one clock at a time. In half the rounds you press at noon and in half you let go at noon, at the same speeds, so it shows whether letting go is as accurate as pressing. The long press depends on that.

`lines/` has you type the first line of a novel. More letters appear with each word. With one switch, a word is done when it is the likeliest guess, so close presses are good enough. With two switches (`?switches=2`), or with a long press on one (`?switches=long`), you choose each word from the guesses, as in the keyboards. A wrong word isn't written.

With `?letters=row`, the letters of a word reach noon one after another, up to five at a time, and you press for every one. The gap between them starts at 0.7 seconds. It shrinks by a fifth when someone presses for the whole row and grows by a quarter when they miss a letter, up to 0.8 seconds, so it ends up near the shortest gap that they can follow about half the time. The question behind it is how close together a keyboard could put the clocks of a likely sequence. In simulation, a person whose presses spread by 0.08 seconds around noon ends at a gap of 0.23 seconds, and one whose presses spread by 0.18 seconds ends at 0.51. This is a setting of the game and not of the keyboard, because in the keyboard a row would come into play for one letter in a hundred ([`kit/README.md`](../kit/README.md), "Likely letters in a row").

`hop/` is a frog that hops to the pad whose clock is at noon. It is for people who don't read yet, and it shows that Nomon can choose anything on a screen.

## Recordings

Each page in `prototypes/` keeps a record of presses in the visitor's browser. The recordings aren't sent anywhere. [Presses](https://jamiebrew.com/nomon/presses/), which every one of those pages links to, downloads or deletes them.

Presses also shows how far each press was from the noon of the clock it was for, with the median and the distance that nine of ten presses are within. It opens recordings that other people downloaded, one below another at the same scale, and reads those files in the browser too.

A recording from `keyboard/` contains the words that the person typed. The format is in [`kit/README.md`](../kit/README.md), with a way to simulate typists who press as a recorded person does.
