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

const wordLeft = (s: string, i: number) => { while (i > 0 && /\s/.test(s[i - 1]!)) i--; while (i > 0 && !/\s/.test(s[i - 1]!)) i--; return i; };
const wordRight = (s: string, i: number) => { while (i < s.length && /\s/.test(s[i]!)) i++; while (i < s.length && !/\s/.test(s[i]!)) i++; return i; };

export function editLine(state: LineState, input: string, key: LineKey, opts: { max?: number } = {}): LineResult {
  const value = state.value;
  const cursor = Math.max(0, Math.min(state.cursor, value.length));
  const done = (v: string, c: number): LineResult => ({ value: v, cursor: c, handled: true });
  const pass: LineResult = { value, cursor: state.cursor, handled: false };

  if (key.return || key.escape || key.tab || key.upArrow || key.downArrow || key.pageUp || key.pageDown) return pass;
  if (key.home) return done(value, 0);
  if (key.end) return done(value, value.length);
  if (key.leftArrow) return done(value, key.ctrl || key.meta ? wordLeft(value, cursor) : Math.max(0, cursor - 1));
  if (key.rightArrow) return done(value, key.ctrl || key.meta ? wordRight(value, cursor) : Math.min(value.length, cursor + 1));
  // Terminals send either code for the Backspace key; both delete backward.
  if (key.backspace || key.delete) return cursor === 0 ? done(value, 0) : done(value.slice(0, cursor - 1) + value.slice(cursor), cursor - 1);
  if (key.ctrl) {
    switch (input) {
      case "a": return done(value, 0);
      case "e": return done(value, value.length);
      case "b": return done(value, Math.max(0, cursor - 1));
      case "f": return done(value, Math.min(value.length, cursor + 1));
      case "d": return done(value.slice(0, cursor) + value.slice(cursor + 1), cursor);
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
  // `input` may hold several characters at once (pasted text); keep the printable ones.
  // Line breaks and tabs inside a paste separate things (several URLs, one per line): one space each.
  let text = input.replace(/[\r\n\t]+/g, " ").replace(/[\x00-\x1f\x7f]/g, "");   // Enter and Tab themselves never get here: they are keys, returned above
  if (!text) return pass;
  if (opts.max !== undefined) text = text.slice(0, Math.max(0, opts.max - value.length));
  return done(value.slice(0, cursor) + text + value.slice(cursor), cursor + text.length);
}
