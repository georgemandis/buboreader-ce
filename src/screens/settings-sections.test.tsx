// Settings as a reader on their own machine sees it: sections, one hint line,
// the views its rows open, and a menu that windows itself on a short terminal.
import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SettingsScreen } from "./settings";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));
const mount = (columns = 120, rows = 40, extra: Partial<React.ComponentProps<typeof SettingsScreen>> = {}) =>
  mountScreen(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} {...extra} />, { columns, rows });
const order = (frame: string, labels: string[]) => { let at = -1; for (const l of labels) { const i = frame.indexOf(l, at + 1); expect(i, l).toBeGreaterThan(at); at = i; } };

test("the menu is grouped into sections in order; the cursor starts on the first row and skips section labels", async () => {
  const s = mount(60);   // under 70 columns there is no owl beside the rows, so lines are just the labels
  const f = s.lastFrame();
  order(f, ["Reading", "> Layout: two panes", "Appearance", "Theme: Bubo", "Account", "Your name: not set", "Bubo", "Update feeds now", "Stats", "About"]);
  expect(f).not.toContain("Experimental");   // a section only an edition with something to try out adds
  expect(f).toMatch(/>\s+Layout: two panes/);
  await s.type("j");
  expect(s.lastFrame()).toMatch(/>\s+Auto-read after 5 s: off/);
  for (let i = 0; i < 4; i++) await s.type("j");     // Links, Mouse, Saved searches, then past the Appearance label
  expect(s.lastFrame()).toMatch(/>\s+Theme: Bubo/);
  await s.type("k");
  expect(s.lastFrame()).toMatch(/>\s+Saved searches: 0/);
  await s.unmount();
});

test("the selected row shows one hint line", async () => {
  const s = mount();
  for (let i = 0; i < 3; i++) await s.type("j");
  expect(s.lastFrame()).toMatch(/>\s+Mouse: off/);
  expect(s.lastFrame()).toContain("Click and scroll in the reader; hold Shift to select text, ⌘ and Shift to open links.");
  expect(s.lastFrame()).not.toContain("Marks a post read after lingering on it.");   // the row above's hint is gone
  await s.unmount();
});

test("the Owl row opens the designer", async () => {
  const s = mount();
  expect(s.lastFrame()).toContain("Owl: design your own");
  for (let i = 0; i < 14; i++) { if (/>\s+Owl:/.test(s.lastFrame())) break; await s.type("j"); }
  await s.type("\r");
  expect(s.lastFrame()).toContain("Prop color");
  await s.unmount();
});

test("the Saved searches row opens the view", async () => {
  q.saveFilter(db, "u", "Rust things", "rust");
  const opened: unknown[] = [];
  const s = mount(120, 40, { onOpenSavedFilter: f => opened.push(f) });
  expect(s.lastFrame()).toContain("Saved searches: 1");
  for (let i = 0; i < 14; i++) { if (/>\s+Saved searches/.test(s.lastFrame())) break; await s.type("j"); }
  await s.type("\r");
  expect(s.lastFrame()).toMatch(/1 Rust things\s+\d+\s+rust/);
  await s.type("j"); await s.type("\r");          // past the pinned Starred row
  expect(opened).toEqual([{ id: expect.any(Number), query: "rust", kind: "search" }]);
  await s.unmount();
});

test("at 24 rows the menu windows itself: every row can be reached and seen", async () => {
  const s = mount(72, 24);
  expect(s.lastFrame().split("\n").length).toBeLessThanOrEqual(20);
  for (let i = 0; i < 20; i++) await s.type("j");
  const f = s.lastFrame();
  expect(f).toMatch(/>\s+About/);
  expect(f.split("\n").length).toBeLessThanOrEqual(20);
  await s.unmount();
});
