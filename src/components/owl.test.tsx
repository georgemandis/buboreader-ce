import { test, expect } from "bun:test";
import React from "react";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { ThemeProvider } from "../theme/context";
import { mountScreen } from "../test/ink-harness";
import { PRESETS } from "./owl-design";
import { Owl, readOwl, saveOwl, owlLines, OWL_VARIANTS } from "./owl";

test("every owl is five lines of at most 12 columns", () => {
  for (const k of ["plain", ...OWL_VARIANTS] as const) {
    const l = owlLines(k);
    expect(l.length).toBe(5);
    for (const s of l) expect(s.length).toBeLessThanOrEqual(12);
  }
});
test("plain is sleepy, paid variants are bright and distinct", () => {
  const plain = owlLines("plain").join("\n");
  expect(plain).toMatch(/-/); expect(plain).not.toMatch(/<3|\^/);
  const paid = OWL_VARIANTS.map(v => owlLines(v).join("\n"));
  for (const p of paid) expect(p).toMatch(/<3|\^/);
  expect(new Set(paid).size).toBe(3);
});
test("Owl draws a design, prop included", async () => {
  const s = mountScreen(<ThemeProvider name="bubo"><Owl kind={{ ...PRESETS.classic, ears: "tophat", quip: "sir" }} /></ThemeProvider>);
  expect(s.lastFrame()).toContain("_[_]_"); expect(s.lastFrame()).toContain("[O.O]  <3"); expect(s.lastFrame()).toContain("sir");
  await s.unmount();
});
test("a named colour is used, theme means accent, and it shows in Mono", async () => {
  process.env.FORCE_COLOR = "1";
  const red = mountScreen(<ThemeProvider name="mono"><Owl kind={{ ...PRESETS.classic, color: "red", propColor: "theme" }} /></ThemeProvider>);
  expect(red.lastFrameRaw()).toContain("\x1b[31m");           // red owl even in Mono
  expect(red.lastFrameRaw()).toMatch(/\[O\.O\]\x1b\[39m  <3/);  // the prop follows the theme: no colour in Mono
  await red.unmount();
  const plain = mountScreen(<ThemeProvider name="mono"><Owl kind={PRESETS.classic} /></ThemeProvider>);
  expect(plain.lastFrameRaw()).not.toMatch(/\x1b\[3[0-7]m/);  // theme colour in Mono is no colour
  await plain.unmount();
  const accent = mountScreen(<ThemeProvider name="bubo"><Owl kind={{ ...PRESETS.classic, propColor: "red" }} /></ThemeProvider>);
  expect(accent.lastFrameRaw()).toContain("\x1b[36m");        // Bubo's accent is cyan
  expect(accent.lastFrameRaw()).toContain("\x1b[31m  <3");    // red heart
  await accent.unmount();
});
test("readOwl and saveOwl round-trip; old values still read", () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  expect(readOwl(db, "u")).toEqual(PRESETS.classic);
  q.setUserSetting(db, "u", "owl", "nightjar"); expect(readOwl(db, "u")).toEqual(PRESETS.nightjar);
  const d = { ...PRESETS.snowy, color: "green" as const, quip: "brr" };
  saveOwl(db, "u", d); expect(readOwl(db, "u")).toEqual(d);
  closeDatabase(db);
});
