# Nomon prototypes

[jamiebrew.com/nomon](https://jamiebrew.com/nomon/) lists Nomon keyboards and games that you can try in a browser, whoever made them and wherever they are hosted. The list is [`prototypes.json`](../prototypes.json).

This repo is a fork of [Nomon-Quick-Click](https://github.com/nbonaker/Nomon-Quick-Click). Its `main` branch is Keith Vertanen's `keith/textslinger-websocket` branch with four additions: `index.html`, `prototypes/`, `kit/` and `tests/zoo/`. We don't edit the other files here, so that new work on that branch can be merged without conflicts.

## Add a prototype

Add an entry to `prototypes.json`. There are three ways to say where the prototype is.

1. If it is already on a website, give the address in `open`.
2. If it is a branch of Nomon-Quick-Click that nobody hosts, give the branch's commit in `branch`, with a folder name. The site includes a copy of that commit at `branches/<folder>/`. The copy changes only when someone changes the commit, so people who test it know which version they used.
3. If it is a small page, put it in `prototypes/<name>/`. It can use anything in `kit/` and in `js/oneclick/engine/`. There is no build step.

| Field | What it is |
| --- | --- |
| `name`, `by` | The prototype's name and the people who made it |
| `idea` | What is different about it, in one line |
| `kind` | `keyboard` or `game` |
| `open` | The address for one switch (`"1"`), for two (`"2"`), or both |
| `source` | Where the code is |
| `picture` | The name of its picture in `pictures/` |

Then take the picture and run the checks. The picture script needs Playwright and `cwebp`.

```sh
node scripts/build-site.mjs
node scripts/pictures.mjs <picture>
node --test tests/zoo/*.test.mjs
```

A push to `main` publishes the site.

## What is here

`keyboard/` works with one switch or two. With two, Space is for letters and Enter is for words. With one, a short press is a letter. A long press starts the word clocks, and letting go at noon picks a word, which is Owen McGirr's idea. The word clocks stand still until then, so you can see where each hand will start. In both, the clocks of the likeliest next letters reach noon first. `?order=spread` places them as QuickClick does, to compare. `?guesses=textslinger` guesses from the words before, with the lab's server, which receives the text. It is off until someone chooses it.

`noon/` is one clock at a time. In half the rounds you press at noon and in half you let go at noon, at the same speeds, so it shows whether letting go is as accurate as pressing. The long press depends on that.

`lines/` has you type the first line of a novel. More letters appear with each word. With one switch, a word is done when it is the likeliest guess, so close presses are good enough. With two switches (`?switches=2`), or with a long press on one (`?switches=long`), you choose each word from the guesses, as in the keyboards. A wrong word isn't written.

`hop/` is a frog that hops to the pad whose clock is at noon. It is for people who don't read yet, and it shows that Nomon can choose anything on a screen.

`runs/` has the letters of a word reach noon one after another. The gap between letters starts at 0.7 seconds. It shrinks by a fifth when someone presses for all five letters and grows by a quarter when they miss one, up to 0.8 seconds, so after twelve words it is near the shortest gap that they can follow about half the time. The question behind it is how close together a keyboard could put the clocks of a likely sequence. If they are too close, a person who misses one waits a full turn. In simulation, a person whose presses spread by 0.08 seconds around noon ends at a gap of 0.23 seconds, and one whose presses spread by 0.18 seconds ends at 0.51. Every word has five different letters among twelve on the screen, so that results can be compared.

## Recordings

Each page keeps a record of presses in the visitor's browser. The recordings aren't sent anywhere. [Presses](https://jamiebrew.com/nomon/presses/), which every page links to, downloads or deletes them.

Presses also shows how far each press was from the noon of the clock it was for, with the median and the distance that nine of ten presses are within. It opens recordings that other people downloaded, one below another at the same scale, and reads those files in the browser too.

A recording from `keyboard/` contains the words that the person typed. The format is in [`kit/README.md`](../kit/README.md), with a way to simulate typists who press as a recorded person does.
