import { test, expect, describe } from "bun:test";
import { parseMouseReports, MOUSE_ON, MOUSE_OFF } from "./mouse";

describe("parseMouseReports", () => {
  test("left click press gives 0-based cell coordinates", () => {
    expect(parseMouseReports("[<0;12;5M")).toEqual([{ kind: "press", button: 0, col: 11, row: 4, shift: false }]);
  });
  test("release, wheel up/down, and modifiers", () => {
    expect(parseMouseReports("[<0;12;5m")[0].kind).toBe("release");
    expect(parseMouseReports("[<64;1;1M")[0].kind).toBe("wheel-up");
    expect(parseMouseReports("[<65;1;1M")[0].kind).toBe("wheel-down");
    expect(parseMouseReports("[<4;3;3M")[0]).toMatchObject({ kind: "press", button: 0, shift: true });
  });
  test("several reports coalesced in one chunk are all parsed, non-mouse input yields none", () => {
    expect(parseMouseReports("[<64;1;1M[<64;1;1M[<65;2;2M").map(r => r.kind)).toEqual(["wheel-up", "wheel-up", "wheel-down"]);
    expect(parseMouseReports("j")).toEqual([]);
  });
  test("motion reports are ignored", () => {
    expect(parseMouseReports("[<32;5;5M")).toEqual([]);
  });
});

test("enable/disable sequences use SGR mode without motion tracking", () => {
  expect(MOUSE_ON).toBe("\x1b[?1000h\x1b[?1006h");
  expect(MOUSE_OFF).toBe("\x1b[?1006l\x1b[?1000l");
});
