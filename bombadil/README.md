# Bombadil: fuzzing the Bubo Reader CE TUI

[Bombadil](https://github.com/antithesishq/bombadil) (Antithesis, MIT) runs the real TUI in a terminal of its own and
drives it with random keys, pastes, clicks and window resizes, checking a set of properties after every step. When one
fails it keeps a trace of every step and screen, which can be replayed, shrunk to a shorter sequence and read state by
state. It is not a replacement for the Bun tests: they say what one sequence of keys should do; this looks for the
sequences nobody thought to write.

## Run it

```bash
scripts/fuzz.sh                         # 5 minutes, 2 runs at a time
scripts/fuzz.sh 30m 4                   # longer, 4 at a time
BOMBADIL_ARGS=--swarm scripts/fuzz.sh   # each run with a random subset of the actions
```

The first run downloads Bombadil 0.9.0 to `.bombadil/` (macOS on Apple silicon, Linux x86_64 or arm64) unless one is
on `PATH`. Each run is a fresh app from `bombadil/start.sh`; traces go to `fuzz-out/` (both git-ignored). The exit code
is 0 when every property held, 2 when one failed.

A failure names the property and the run, for example `noReplacementChars: 3`. Then:

```bash
bombadil trace fuzz-out/run-3.bin --screen               # every state: the action, the time, the screen
bombadil trace fuzz-out/run-3.bin --json --screen | jq   # the same as JSON
bombadil terminal shrink --trace fuzz-out/run-3.bin --property noReplacementChars \
  --specification bombadil/spec.ts --columns 100 --rows 30 -- "$PWD/bombadil/start.sh"   # a shorter sequence
```

`.github/workflows/fuzz.yml` runs 5 minutes on every push to main, 30 minutes nightly, and any length by hand
(Actions, fuzz, Run workflow). Not on pull requests: it takes minutes. A failure keeps `fuzz-out/` as an artifact.

## Files

| File | What it is |
|---|---|
| `bombadil/common.ts` | The properties and actions every Bubo app shares. The same file in every Bubo repository: change it in all of them. |
| `bombadil/spec.ts` | This app's specification: the shared properties, and the keys and text it types. |
| `bombadil/start.sh` | Starts one fresh, seeded copy of the app for one run. Two feeds and five posts written straight to a fresh database by `bombadil/seed.ts`: the app will not fetch from a local address. |
| `scripts/fuzz.sh` | Runs the campaign. The same in every Bubo repository. |

## The properties

| Property | Holds when |
|---|---|
| `noCrash` | The crash guard's line ("… hit an error and had to close") never shows. |
| `neverExits` | The app never exits. The specs never type q or Ctrl+C, so an exit is a crash or a bug. |
| `noLeakedValues` | No `undefined`, `NaN`, `[object Object]`, `Invalid Date` or `Infinity` on screen. |
| `noReplacementChars` | No U+FFFD (`�`) on screen: half a character, or broken UTF-8, was drawn. |
| `neverBlank` | The screen is never blank for more than 2 seconds. |
| `headerOnTop` | Within 3 seconds of any step, the top row is the app's header (" Bubo …"), or the window is too small and the app says so ("Make this window …"): nothing grew past the window or left old lines above it. |

To add one, write it in `spec.ts` (or `common.ts`, for every app) and export it; see the
[Bombadil manual](https://antithesishq.github.io/bombadil/). A new property that fails at once is usually a property
that is wrong: read the trace before changing the app.

## What it has found

Each entry: the property that failed, what a person would have seen, the cause, and the fix with the test that now
holds it. Add to this list when a run finds something, fixed or not.

### Moving or deleting through an emoji split it in half (fixed)

- **Property:** `noReplacementChars`, found in Bubo Tasks on 19 December 2026, in its first five-minute run.
- **Seen:** in any text field, type 🎑, press ←, type `A`: the field shows `�A�`, and saved, the broken text is stored.
- **Cause:** `src/input/line-edit.ts` moved the cursor, deleted and trimmed to a limit one UTF-16 code unit at a time.
  An emoji is two code units (a flag four, a family joined with ZWJ more), so ←, →, Backspace, Ctrl+B, Ctrl+F, Ctrl+D
  and a paste cut at a limit could each stop inside one and leave a lone surrogate.
- **Fix:** every step is one grapheme (`Intl.Segmenter`); a cursor handed in mid-character is moved back to its start.
  The same file is in every Bubo app, and every one had the bug.
- **Test:** `src/input/line-edit.test.ts`, "one step is one grapheme".

### The cursor's cell drew half an emoji (fixed)

- **Property:** `noReplacementChars`, found in Bubo Tasks' brain dump on 19 December 2026.
- **Seen:** with the cursor on an emoji (Ctrl+A onto a line that starts with one), the cursor's cell showed `��`.
- **Cause:** `LineText` in `src/components/line-input.tsx` drew the cell under the cursor as `value[c]`, one code unit.
- **Fix:** the cell is the whole character under the cursor. The same code is in every Bubo app.
- **Test:** `src/components/line-text.test.tsx`.

### Making the window smaller pushed the header off the top and left old lines behind (fixed)

- **Property:** `headerOnTop`, found in every Bubo app on 19 December 2026.
- **Seen:** narrow or shorten the window and, for a moment or until the next key, the frame is taller than the window:
  the header scrolls off the top, and lines from the old frame stay on screen above or between the new ones. The same
  happens on a terminal that draws an emoji wider than the app measured it (below).
- **Cause:** on a resize Ink first draws the frame laid out for the old size. Its lines are wider than the window, so
  the terminal wraps them onto rows Ink does not know it drew, the screen scrolls, and Ink, which redraws only what
  changed since the last frame, never clears what scrolled. The app's own redraw at the new size comes a frame later.
- **Fix:** line wrap is off (DECAWM, `ESC [?7l`) while the app is on screen, so a line too wide is cut at the edge and
  never adds a row; every way out turns it back on (the normal exit, the crash guard, the session host's trailer and
  the Go server's copy of it). And `src/hooks/use-terminal-size.ts` clears and redraws the screen whole 80 ms after
  the window gets smaller, once the app has drawn at the new size.
- **Test:** the property itself: 16 to 24 runs of 4 minutes per app are clean with it. The tests that pin the bytes
  written on the way out (`src/crash.test.ts`, the host's trailer tests, `server/*_test.go`) now include `ESC [?7h`.

### Known, not a bug: flags and joined emoji are wider in some terminals than the apps assume

- **Seen:** with a flag (🇯🇵) or a family joined with ZWJ (👨‍👩‍👧) on screen, Bombadil's terminal draws the line wider than
  the app laid it out. Before the fix above this wrapped and scrolled the header away; now the line is cut at the edge,
  and at worst the columns after the emoji on that line sit a little to the right.
- **Cause:** the apps measure with `string-width`, which counts each as 2 columns, as macOS Terminal, iTerm2, kitty and
  Ghostty draw them. Bombadil's terminal draws them as their parts (4 and 6 columns), as many Linux terminals, tmux and
  older terminals do. Neither is wrong; the apps cannot ask the terminal which it does.
- **Status:** left as it is. The specs type these characters, so any new way they break a screen will show.

### Not bugs: what the specification got wrong first

- A run ended because generated text contained a `q`, which quits from a list screen. Words and Unicode text in the
  specs no longer hold a q.

