import { test, expect } from "bun:test";
import stringWidth from "string-width";

// Regression guard for patches/string-width@8.2.1.patch.
//
// Under Bun (JavaScriptCore) the /^\p{RGI_Emoji}$/v test inside string-width
// costs ~4.5µs per grapheme, so measuring a 200-column rule of "─" took ~1ms
// unpatched — and Ink measures every Text node, per character, several times
// per frame. That single regex was ~76% of all CPU time per keypress. The patch
// memoizes widths for single-code-point clusters; this test fails if the patch
// is ever dropped (unpatched: ~1000ms for the loop below; patched: ~15ms).
test("string-width is fast for non-ASCII box-drawing text (patch applied)", () => {
  const rule = "─".repeat(200);
  stringWidth(rule); // warm
  const start = performance.now();
  for (let i = 0; i < 1000; i++) stringWidth(rule);
  const elapsed = performance.now() - start;
  expect(elapsed).toBeLessThan(300);
});

test("patched string-width keeps upstream width semantics", () => {
  expect(stringWidth("─".repeat(3))).toBe(3);
  expect(stringWidth("日本")).toBe(4);
  expect(stringWidth("👍")).toBe(2);
  expect(stringWidth("👨‍👩‍👧")).toBe(2);
  expect(stringWidth("é")).toBe(1);
  expect(stringWidth("\x1b[31mhi\x1b[0m")).toBe(2);
  expect(stringWidth("가")).toBe(2);
  expect(stringWidth("ｱ")).toBe(1);
  expect(stringWidth("​")).toBe(0);
  expect(stringWidth("★ ↑ ·")).toBe(5);
});
