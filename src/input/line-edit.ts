// One line of text and a cursor. Every text field in Bubo edits through this
// one function, so they all move and delete the same way, in the readline
// (emacs) tradition a terminal user already has in their fingers:
//
//   ← →  Ctrl-B Ctrl-F     one character        Ctrl-A Home / Ctrl-E End   start / end
//   Alt-B Alt-F (or Ctrl/Alt with ← →)   one word
//   Backspace               delete before        Ctrl-D   delete under the cursor
//   Ctrl-K  to the end      Ctrl-U  to the start      Ctrl-W  the word before
//
// Pure: state and a key in, state out. `handled` is false for keys a field
// does not own (Enter, Esc, Tab, ↑ ↓, Ctrl-C, …) so the caller can act on them.

export interface LineState { value: string; cursor: number }
export interface LineKey {
  leftArrow?: boolean; rightArrow?: boolean; upArrow?: boolean; downArrow?: boolean;
  home?: boolean; end?: boolean; pageUp?: boolean; pageDown?: boolean;
  backspace?: boolean; delete?: boolean; return?: boolean; escape?: boolean; tab?: boolean;
  ctrl?: boolean; meta?: boolean; shift?: boolean;
}
export interface LineResult extends LineState { handled: boolean }

// The cursor is a code-unit offset into `value`, but it only ever rests between
// graphemes: an emoji (two code units, or many joined by ZWJ), a letter with a
// combining accent, a flag. One step left or right, and one Backspace or
// Ctrl-D, is one grapheme, so a field never splits a character in half and
// shows (or saves) a lone surrogate as U+FFFD.
/** ESC and the sequence it starts: a CSI (arrows, Page Down, a paste's markers, colours) or an OSC string up to its end. A lone ESC is dropped with the other control characters. */
const ESCAPE_SEQUENCE = /\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?)/g;
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const boundaries = (s: string): number[] => { const b = [0]; for (const g of segmenter.segment(s)) b.push(g.index + g.segment.length); return b; };
const prevGrapheme = (s: string, i: number) => { let p = 0; for (const b of boundaries(s)) { if (b >= i) break; p = b; } return p; };
const nextGrapheme = (s: string, i: number) => { for (const b of boundaries(s)) if (b > i) return b; return s.length; };
/** The cursor moved back onto the grapheme boundary at or before it: for a caller that keeps a column from another line. */
export const snap = (s: string, i: number) => { let p = 0; for (const b of boundaries(s)) { if (b > i) break; p = b; } return p; };
/** At most `n` code units of `s`, cut at a grapheme boundary. */
const fit = (s: string, n: number) => s.slice(0, snap(s, Math.max(0, n)));

const wordLeft = (s: string, i: number) => { while (i > 0 && /\s/.test(s[i - 1]!)) i--; while (i > 0 && !/\s/.test(s[i - 1]!)) i--; return i; };
const wordRight = (s: string, i: number) => { while (i < s.length && /\s/.test(s[i]!)) i++; while (i < s.length && !/\s/.test(s[i]!)) i++; return i; };

export function editLine(state: LineState, input: string, key: LineKey, opts: { max?: number } = {}): LineResult {
  const value = state.value;
  const cursor = snap(value, Math.max(0, Math.min(state.cursor, value.length)));
  const done = (v: string, c: number): LineResult => ({ value: v, cursor: c, handled: true });
  const pass: LineResult = { value, cursor: state.cursor, handled: false };

  if (key.return || key.escape || key.tab || key.upArrow || key.downArrow || key.pageUp || key.pageDown) return pass;
  if (key.home) return done(value, 0);
  if (key.end) return done(value, value.length);
  if (key.leftArrow) return done(value, key.ctrl || key.meta ? wordLeft(value, cursor) : prevGrapheme(value, cursor));
  if (key.rightArrow) return done(value, key.ctrl || key.meta ? wordRight(value, cursor) : nextGrapheme(value, cursor));
  // Terminals send either code for the Backspace key; both delete backward.
  if (key.backspace || key.delete) { if (cursor === 0) return done(value, 0); const p = prevGrapheme(value, cursor); return done(value.slice(0, p) + value.slice(cursor), p); }
  if (key.ctrl) {
    switch (input) {
      case "a": return done(value, 0);
      case "e": return done(value, value.length);
      case "b": return done(value, prevGrapheme(value, cursor));
      case "f": return done(value, nextGrapheme(value, cursor));
      case "d": return done(value.slice(0, cursor) + value.slice(nextGrapheme(value, cursor)), cursor);
      case "k": return done(value.slice(0, cursor), cursor);
      case "u": return done(value.slice(cursor), 0);
      case "w": { const start = wordLeft(value, cursor); return done(value.slice(0, start) + value.slice(cursor), start); }
      default: return pass;
    }
  }
  if (key.meta) {
    if (input === "b") return done(value, wordLeft(value, cursor));
    if (input === "f") return done(value, wordRight(value, cursor));
    return pass;
  }
  // `input` may hold several characters at once (pasted text, or keys that arrived together); keep the printable ones.
  // An escape sequence among them (an arrow or Page Down typed with the text, a paste's own markers, a colour) goes
  // whole: dropping only its ESC would leave "[6~" or "[201~" in the field. Line breaks and tabs inside a paste
  // separate things (several URLs, one per line): one space each.
  let text = input.replace(ESCAPE_SEQUENCE, "").replace(/[\r\n\t]+/g, " ").replace(/[\x00-\x1f\x7f]/g, "");   // Enter and Tab themselves never get here: they are keys, returned above
  if (!text) return pass;
  if (opts.max !== undefined) text = fit(text, opts.max - value.length);
  return done(value.slice(0, cursor) + text + value.slice(cursor), cursor + text.length);
}
