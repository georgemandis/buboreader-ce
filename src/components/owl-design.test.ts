import { test, expect } from "bun:test";
import stringWidth from "string-width";
import {
  EARS, EYES, PROPS, OWL_COLORS, PRESETS, DEFAULT_DESIGN, QUIP_MAX,
  cleanQuip, parseDesign, serializeDesign, designParts, designLines, randomDesign, type OwlDesign,
} from "./owl-design";

test("presets draw exactly the current owls", () => {
  expect(designLines(PRESETS.classic)).toEqual(["  ,___,", "  [O.O]  <3", "  /)v )", '  -"-"-', "   hoot"]);
  expect(designLines(PRESETS.nightjar)).toEqual(["  ^^^^^", "  [0.0]", "  /)v )", '  -"-"-', "  night"]);
  expect(designLines(PRESETS.snowy)).toEqual(["  ,^_^,", "  [o.o]  <3", "  /)v )", '  -"-"-', "  snowy"]);
  expect(DEFAULT_DESIGN).toEqual(PRESETS.classic);
});

test("parts: sizes, ASCII rules, unique ids", () => {
  const ascii = /^[\x20-\x7e]*$/;
  for (const p of EARS) { expect(p.art.length).toBe(5); expect(p.art).toMatch(ascii); }
  for (const p of EYES) { expect(p.art.length).toBe(3); expect(p.art).toMatch(ascii); }
  for (const p of PROPS) { expect(stringWidth(p.art)).toBeLessThanOrEqual(5); expect(p.art).not.toMatch(/\p{Emoji_Presentation}|️/u); }
  for (const list of [EARS, EYES, PROPS]) expect(new Set(list.map(p => p.id)).size).toBe(list.length);
  expect(EARS.length).toBe(13); expect(EYES.length).toBe(18); expect(PROPS.length).toBe(23);
  expect(OWL_COLORS).toEqual(["theme", "red", "green", "yellow", "blue", "magenta", "cyan", "white"]);
  expect(QUIP_MAX).toBe(12);
});

test("every combination with a 12-character quip is 5 lines within 14 columns", () => {
  for (const e of EARS) for (const y of EYES) for (const p of PROPS) {
    const l = designLines({ ...DEFAULT_DESIGN, ears: e.id, eyes: y.id, prop: p.id, quip: "twelve chars" });
    expect(l.length).toBe(5);
    for (const s of l) expect(stringWidth(s)).toBeLessThanOrEqual(14);
  }
});

test("designParts keeps the prop off the eyes line", () => {
  expect(designParts(PRESETS.classic)).toEqual({ lines: ["  ,___,", "  [O.O]", "  /)v )", '  -"-"-', "   hoot"], prop: "<3" });
  expect(designParts(PRESETS.nightjar).prop).toBe("");
});

test("empty quip leaves an empty fifth line", () => {
  expect(designLines({ ...DEFAULT_DESIGN, quip: "" })[4]).toBe("");
});

test("parseDesign reads old names, round-trips, and repairs junk field by field", () => {
  expect(parseDesign("snowy")).toEqual(PRESETS.snowy);
  expect(parseDesign(null)).toEqual(DEFAULT_DESIGN);
  expect(parseDesign("{")).toEqual(DEFAULT_DESIGN);
  expect(parseDesign("[1]")).toEqual(DEFAULT_DESIGN);
  for (const name of ["toString", "constructor", "__proto__", "hasOwnProperty"]) expect(parseDesign(name)).toEqual(DEFAULT_DESIGN);
  const d: OwlDesign = { ears: "tophat", eyes: "wide", prop: "none", color: "red", propColor: "cyan", quip: "hi" };
  expect(parseDesign(serializeDesign(d))).toEqual(d);
  expect(parseDesign('{"ears":"nope","eyes":"zero","color":"puce","quip":7}')).toEqual({ ...DEFAULT_DESIGN, eyes: "zero" });
  expect(parseDesign(JSON.stringify({ ...d, quip: "é\nhello " + "x".repeat(400) })).quip).toBe("hello xxxxxx");
});

test("cleanQuip", () => {
  expect(cleanQuip("héllo\tthere, world!")).toBe("hllothere, w");
});

test("randomDesign keeps the quip and uses valid parts", () => {
  const d = randomDesign({ ...DEFAULT_DESIGN, quip: "mine" }, () => 0.999);
  expect(d.quip).toBe("mine");
  expect(d).toMatchObject({ ears: EARS.at(-1)!.id, eyes: EYES.at(-1)!.id, prop: PROPS.at(-1)!.id, color: "white", propColor: "white" });
});
