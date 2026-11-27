// Text width: on a very wide terminal, article text that runs to the edge is
// hard to read. A reader can cap it (Settings → Text width); the default is
// full width, as it has always been.
import { test, expect } from "bun:test";
import React from "react";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { TextWidthContext, TEXT_WIDTHS, capWidth, centerPad, textWidthLabel } from "./text-width";
import { FocusReader } from "../components/focus-reader";
import { clearPostCache } from "./post-cache";
import { readTextWidth, cycleTextWidth } from "../app-settings";
import { ArticleView } from "../components/article-view";
import { SettingsScreen } from "../screens/settings";
import { ChromeProvider } from "../components/chrome";
import { mountScreen } from "../test/ink-harness";
import type { PostWithState } from "../types";

const LONG = "The quick brown fox jumps over the lazy dog and keeps on running through the field. ".repeat(12);
const post: PostWithState = { id: 1, feedId: 1, guid: "g", title: "A post", link: "https://x.example/p", content: `<p>${LONG}</p>`, summary: "", pubDate: new Date().toISOString(), author: "", imageUrl: null, read: 0, starred: 0, feedTitle: "X", category: "" };
const widest = (frame: string) => Math.max(...frame.split("\n").map(l => l.trimEnd().length));

test("the choices, their labels, and the cap itself", () => {
  expect(TEXT_WIDTHS).toEqual([0, 100, 80, 66]);
  expect(TEXT_WIDTHS.map(textWidthLabel)).toEqual(["full", "100 columns", "80 columns", "66 columns"]);
  expect(capWidth(200, 0)).toBe(200);        // full: untouched
  expect(capWidth(200, 80)).toBe(80);
  expect(capWidth(60, 80)).toBe(60);         // a terminal narrower than the cap is unchanged
});

test("the setting defaults to full, cycles through the choices, and is remembered per reader", () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u"); q.ensureUser(db, "v");
  expect(readTextWidth(db, "u")).toBe(0);
  expect([cycleTextWidth(db, "u"), cycleTextWidth(db, "u"), cycleTextWidth(db, "u"), cycleTextWidth(db, "u")]).toEqual([100, 80, 66, 0]);
  cycleTextWidth(db, "u");
  expect(readTextWidth(db, "u")).toBe(100); expect(readTextWidth(db, "v")).toBe(0);
  q.setUserSetting(db, "u", "text_width", "banana");
  expect(readTextWidth(db, "u")).toBe(0);     // anything unknown reads as full
  closeDatabase(db);
});

test("an article on a wide screen runs to the edge by default and stops at the chosen width when capped", async () => {
  const full = mountScreen(<ArticleView post={post} width={160} height={30} />, { columns: 160, rows: 34 });
  expect(widest(full.lastFrame())).toBeGreaterThan(120);
  await full.unmount();
  const capped = mountScreen(<TextWidthContext.Provider value={66}><ArticleView post={post} width={160} height={30} /></TextWidthContext.Provider>, { columns: 160, rows: 34 });
  const f = capped.lastFrame();
  expect(widest(f)).toBeLessThanOrEqual(66); expect(widest(f)).toBeGreaterThan(50);
  expect(f).toContain("lazy dog");
  await capped.unmount();
  const narrow = mountScreen(<TextWidthContext.Provider value={100}><ArticleView post={post} width={60} height={30} /></TextWidthContext.Provider>, { columns: 60, rows: 34 });
  expect(widest(narrow.lastFrame())).toBeLessThanOrEqual(60); expect(widest(narrow.lastFrame())).toBeGreaterThan(45);
  await narrow.unmount();
});

test("Settings has a Text width row that shows the current choice and asks for the next on Enter", async () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  let asked = 0;
  const s = mountScreen(<ChromeProvider><SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} textWidth={0} onCycleTextWidth={() => { asked++; }} /></ChromeProvider>, { columns: 110, rows: 34 });
  expect(s.lastFrame()).toContain("Text width: full");
  for (let i = 0; i < 30 && !/>\s+Text width/.test(s.lastFrame()); i++) await s.type("j");
  expect(s.lastFrame()).toContain("How wide article text runs on a wide terminal.");
  await s.type("\r");
  expect(asked).toBe(1);
  await s.unmount();
  const t = mountScreen(<ChromeProvider><SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} textWidth={66} onCycleTextWidth={() => {}} /></ChromeProvider>, { columns: 110, rows: 34 });
  expect(t.lastFrame()).toContain("Text width: 66 columns");
  await t.unmount(); closeDatabase(db);
});

test("in the full-screen reader a capped article sits in the middle of the screen; the strip above stays put", async () => {
  expect(centerPad(160, 66)).toBe(47); expect(centerPad(160, 0)).toBe(0); expect(centerPad(60, 66)).toBe(0);
  clearPostCache();   // posts are cached by id for the life of the process
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://x.example/f", "X", null);
  q.upsertFeedItems(db, f, [{ guid: "g", title: "A post", link: "https://x.example/p", content: `<p>${LONG}</p>`, summary: "", pubDate: new Date().toISOString(), author: "", imageUrl: null }]);
  const row = q.getUserPostList(db, "u", { filter: "all" });
  const s = mountScreen(<ChromeProvider><TextWidthContext.Provider value={66}><FocusReader db={db} posts={row} index={0} onIndexChange={() => {}} onBack={() => {}} strip={{ label: "Posts" }} /></TextWidthContext.Provider></ChromeProvider>, { columns: 160, rows: 34 });
  const lines = s.lastFrame().split("\n");
  const body = lines.filter(l => l.includes("quick brown fox") || l.includes("lazy dog"));
  expect(body.length).toBeGreaterThan(3);
  for (const l of body) { expect(l.length - l.trimStart().length).toBeGreaterThanOrEqual(46); expect(l.trimEnd().length).toBeLessThanOrEqual(48 + 66); }
  expect(lines.find(l => l.includes("Posts · 1/1"))!.search(/\S/)).toBeLessThan(4);
  await s.unmount(); closeDatabase(db);
});
