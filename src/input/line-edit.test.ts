// One line of text and a cursor: the editing every text field shares.
import { test, expect } from "bun:test";
import { editLine, type LineKey } from "./line-edit";

const K = (k: Partial<LineKey> = {}): LineKey => ({ ...k });
const at = (value: string, cursor = value.length) => ({ value, cursor });
const run = (start: { value: string; cursor: number }, ...steps: [string, Partial<LineKey>?][]) =>
  steps.reduce((s, [input, key]) => { const r = editLine(s, input, K(key)); return { value: r.value, cursor: r.cursor }; }, start);

test("typing inserts at the cursor; a pasted chunk goes in whole, control characters dropped", () => {
  expect(run(at("feed:kottke"), ["", { ctrl: true }], ["a", { ctrl: true }], ["-"])).toEqual({ value: "-feed:kottke", cursor: 1 });
  expect(run(at("ac", 1), ["b"])).toEqual({ value: "abc", cursor: 2 });
  expect(run(at(""), ["hello\x1bworld"])).toEqual({ value: "helloworld", cursor: 10 });
  // Line breaks and tabs inside a paste separate things (a list of URLs); they become one space, not nothing.
  expect(run(at(""), ["a.example/feed, b.example\nc.example/feed"]).value).toBe("a.example/feed, b.example c.example/feed");
  expect(run(at(""), ["one\r\n\ttwo"]).value).toBe("one two");
  expect(run(at("b.example"), ["\n"], ["c"]).value).toBe("b.example c");   // a pasted line break often arrives as a keystroke of its own
});
test("start and end: Ctrl-A, Ctrl-E, Home, End", () => {
  expect(run(at("abc"), ["a", { ctrl: true }]).cursor).toBe(0);
  expect(run(at("abc", 0), ["e", { ctrl: true }]).cursor).toBe(3);
  expect(run(at("abc"), ["", { home: true }]).cursor).toBe(0);
  expect(run(at("abc", 1), ["", { end: true }]).cursor).toBe(3);
});
test("one character: arrows, Ctrl-B, Ctrl-F, stopping at the ends", () => {
  expect(run(at("abc"), ["", { leftArrow: true }], ["b", { ctrl: true }]).cursor).toBe(1);
  expect(run(at("abc", 0), ["", { leftArrow: true }]).cursor).toBe(0);
  expect(run(at("abc", 1), ["", { rightArrow: true }], ["f", { ctrl: true }], ["f", { ctrl: true }]).cursor).toBe(3);
});
test("one word: Alt-B, Alt-F and Ctrl/Alt with the arrows", () => {
  const s = at("feed:kottke  is:unread -apple");
  expect(run(s, ["b", { meta: true }]).cursor).toBe(23);
  expect(run(s, ["b", { meta: true }], ["b", { meta: true }]).cursor).toBe(13);
  expect(run(at(s.value, 0), ["f", { meta: true }]).cursor).toBe(11);
  expect(run(at(s.value, 11), ["f", { meta: true }]).cursor).toBe(22);
  expect(run(s, ["", { leftArrow: true, ctrl: true }]).cursor).toBe(23);
  expect(run(at(s.value, 0), ["", { rightArrow: true, meta: true }]).cursor).toBe(11);
});
test("deleting: backward (both keys terminals send), forward with Ctrl-D, nothing at an end", () => {
  expect(run(at("abc", 2), ["", { backspace: true }])).toEqual({ value: "ac", cursor: 1 });
  expect(run(at("abc", 2), ["", { delete: true }])).toEqual({ value: "ac", cursor: 1 });
  expect(run(at("abc", 0), ["", { backspace: true }])).toEqual({ value: "abc", cursor: 0 });
  expect(run(at("abc", 1), ["d", { ctrl: true }])).toEqual({ value: "ac", cursor: 1 });
  expect(run(at("abc", 3), ["d", { ctrl: true }])).toEqual({ value: "abc", cursor: 3 });
});
test("kill: Ctrl-K to the end, Ctrl-U to the start, Ctrl-W the word before", () => {
  expect(run(at("one two three", 4), ["k", { ctrl: true }])).toEqual({ value: "one ", cursor: 4 });
  expect(run(at("one two three", 4), ["u", { ctrl: true }])).toEqual({ value: "two three", cursor: 0 });
  expect(run(at("one two three"), ["w", { ctrl: true }])).toEqual({ value: "one two ", cursor: 8 });
  expect(run(at("one two  "), ["w", { ctrl: true }])).toEqual({ value: "one ", cursor: 4 });
});
test("keys a field does not own are reported unhandled and change nothing", () => {
  for (const key of [{ return: true }, { escape: true }, { tab: true }, { upArrow: true }, { downArrow: true }, { pageUp: true }]) {
    expect(editLine(at("abc", 1), key.tab ? "\t" : "", K(key))).toEqual({ value: "abc", cursor: 1, handled: false });
  }
  expect(editLine(at("abc", 1), "c", K({ ctrl: true })).handled).toBe(false);   // Ctrl-C is not ours
  expect(editLine(at("abc", 1), "x", K({ meta: true })).handled).toBe(false);
  expect(editLine(at("abc", 1), "", K({})).handled).toBe(false);
});
test("a limit stops typing and trims a paste; a cursor past the end is pulled back", () => {
  expect(editLine(at("abcd"), "ef", K({}), { max: 5 })).toEqual({ value: "abcde", cursor: 5, handled: true });
  expect(editLine(at("abcde"), "f", K({}), { max: 5 })).toEqual({ value: "abcde", cursor: 5, handled: true });
  expect(editLine({ value: "ab", cursor: 9 }, "c", K({}))).toEqual({ value: "abc", cursor: 3, handled: true });
});
// Found by Bombadil (bombadil/README.md): typing 🎑, then ← and A, drew "\uFFFDA\uFFFD".
test("one step is one grapheme: an emoji, a flag or an accent is never split", () => {
  const lone = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  expect(run(at("a🎑"), ["", { leftArrow: true }], ["A"])).toEqual({ value: "aA🎑", cursor: 2 });
  expect(run(at("🎑b", 0), ["", { rightArrow: true }]).cursor).toBe(2);
  expect(run(at("a🎑"), ["b", { ctrl: true }]).cursor).toBe(1);
  expect(run(at("🎑", 0), ["f", { ctrl: true }]).cursor).toBe(2);
  expect(run(at("a🎑"), ["", { backspace: true }])).toEqual({ value: "a", cursor: 1 });
  expect(run(at("🎑a", 0), ["d", { ctrl: true }])).toEqual({ value: "a", cursor: 0 });
  // A family joined by ZWJ, a flag and a combining accent are each one step.
  const family = "👨‍👩‍👧";
  expect(run(at(`x${family}`), ["", { leftArrow: true }]).cursor).toBe(1);
  expect(run(at("🇯🇵"), ["", { backspace: true }]).value).toBe("");
  expect(run(at("e\u0301"), ["", { backspace: true }]).value).toBe("");
  // A cursor handed in mid-character is moved back onto its start.
  expect(editLine({ value: "🎑", cursor: 1 }, "A", K({}))).toEqual({ value: "A🎑", cursor: 1, handled: true });
  // A limit trims a paste at a whole character.
  expect(editLine(at("abcd"), "🎑", K({}), { max: 5 }).value).toBe("abcd");
  for (const v of ["a🎑b", family, "🇯🇵x"]) {
    let s = at(v);
    for (const key of [{ leftArrow: true }, { backspace: true }, { rightArrow: true }, { leftArrow: true }, { leftArrow: true }]) {
      s = run(s, ["", key]); s = run(s, ["Z"]);
      expect(lone.test(s.value)).toBe(false);
    }
  }
});

test("an escape sequence in text that arrives at once goes whole: no [6~ or [201~ is left in the field", () => {
  const at = (input: string) => editLine({ value: "", cursor: 0 }, input, {} as LineKey);
  expect(at("ab\x1b[6~cd").value).toBe("abcd");                 // Page Down typed with the text
  expect(at("\x1b[200~one\x1b[201~").value).toBe("one");        // a paste's own markers
  expect(at("x\x1b[31mred\x1b[0m").value).toBe("xred");         // a colour
  expect(at("a\x1b[1;5Cb").value).toBe("ab");                   // Ctrl+Right
  expect(at("t\x1b]0;title\x07u").value).toBe("tu");            // a window title
  expect(at("é\x1b").value).toBe("é");                          // a lone ESC at the end
});
