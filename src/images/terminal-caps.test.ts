import { test, expect, describe } from "bun:test";
import { parseProbeReplies, PROBE_SEQUENCE, chooseProtocol } from "./terminal-caps";

// Replies arrive through Ink's useInput as fragments with the leading ESC
// stripped; the parser works on the concatenation of everything captured.
describe("parseProbeReplies", () => {
  test("detects Kitty graphics from the APC OK reply", () => {
    const caps = parseProbeReplies("_Gi=31;OK\\[?62;22c");
    expect(caps.kitty).toBe(true);
    expect(caps.da1).toBe(true);
  });
  test("detects iTerm2 from XTVERSION", () => {
    const caps = parseProbeReplies("P>|iTerm2 3.5.0\\[?62;4;22c");
    expect(caps.iterm2).toBe(true);
    expect(caps.kitty).toBe(false);
    expect(caps.sixel).toBe(true);
    expect(caps.terminalName).toBe("iTerm2 3.5.0");
  });
  test("WezTerm and mintty count as iTerm2-capable", () => {
    expect(parseProbeReplies("P>|WezTerm 20240203\\[?65;22c").iterm2).toBe(true);
    expect(parseProbeReplies("P>|mintty 3.7.0\\[?64;4c").iterm2).toBe(true);
  });
  test("a terminal that answers only DA1 gets no graphics protocol", () => {
    const caps = parseProbeReplies("[?1;2c");
    expect(caps).toMatchObject({ kitty: false, iterm2: false, sixel: false, da1: true });
  });
  test("ignores a Kitty error reply", () => {
    expect(parseProbeReplies("_Gi=31;EINVAL\\[?62c").kitty).toBe(false);
  });
});

describe("chooseProtocol", () => {
  test("prefers kitty, then iterm2, then half-blocks", () => {
    expect(chooseProtocol({ kitty: true, iterm2: true, sixel: false, da1: true, terminalName: "" }, {})).toBe("kitty");
    expect(chooseProtocol({ kitty: false, iterm2: true, sixel: false, da1: true, terminalName: "" }, {})).toBe("iterm2");
    expect(chooseProtocol({ kitty: false, iterm2: false, sixel: true, da1: true, terminalName: "" }, {})).toBe("halfblock");
  });
  test("falls back to environment hints when the probe found nothing (local runs)", () => {
    const none = { kitty: false, iterm2: false, sixel: false, da1: false, terminalName: "" };
    expect(chooseProtocol(none, { TERM_PROGRAM: "iTerm.app" })).toBe("iterm2");
    expect(chooseProtocol(none, { KITTY_WINDOW_ID: "1" })).toBe("kitty");
    expect(chooseProtocol(none, { TERM_PROGRAM: "Apple_Terminal" })).toBe("halfblock");
  });
});

test("PROBE_SEQUENCE asks XTVERSION, a Kitty query, then DA1 last", () => {
  expect(PROBE_SEQUENCE.indexOf("\x1b[>q")).toBeGreaterThanOrEqual(0);
  expect(PROBE_SEQUENCE.indexOf("\x1b_Gi=31,")).toBeGreaterThan(PROBE_SEQUENCE.indexOf("\x1b[>q"));
  expect(PROBE_SEQUENCE.endsWith("\x1b[c")).toBe(true);
});
