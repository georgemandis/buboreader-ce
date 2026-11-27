import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { App } from "../app";
import { Loading } from "../components/loading";
import { mountScreen } from "../test/ink-harness";

// The Mono theme means "no colors": every screen's chrome must emit no SGR
// color code. The article renderer is theme-unaware on purpose, so the
// stops avoid frames with an article body.
const COLOR = /\x1b\[(3[0-7]|9[0-7]|38;)/;
const ME = "MonoMonoMonoMonoMono";
let db: Database;
beforeEach(() => {
  process.env.FORCE_COLOR = "1";
  db = openDatabase(":memory:");
  q.ensureUser(db, ME);
  q.setUserSetting(db, ME, "theme", "mono");
  const a = q.addFeed(db, ME, "https://a.example/feed", "A feed", null);
  q.addFeed(db, ME, "https://b.example/feed", "B feed", null);
  q.updateFeedMeta(db, a, { lastError: "HTTP 503" });
  q.upsertFeedItems(db, a, [1, 2].map(i => ({ guid: `g${i}`, title: `Post ${i}`, link: `https://a.example/${i}`, content: "", summary: "", pubDate: new Date().toISOString(), author: null, imageUrl: null })));
  const first = (db.query("SELECT id FROM feed_items").get() as { id: number }).id;
  q.setStarred(db, ME, first, true);
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

test("the Mono theme renders the chrome of every screen without a single color code", async () => {
  const s = mountScreen(<App db={db} userId={ME} />, { columns: 100, rows: 30 });
  await sleep(1200);
  const since = () => { const o = s.output(); const i = o.lastIndexOf("Bubo Reader"); return o.slice(Math.max(0, i - 4000)); };
  const expectNoColor = async (name: string) => { expect(since(), name).not.toMatch(COLOR); };
  // Feeds: a failing feed marker, a status message, the edit form, the delete dialog
  await expectNoColor("home with posts");
  await s.type("M"); await sleep(60); await expectNoColor("mark-all dialog"); await s.type("n"); await sleep(60);
  await s.type("T"); await sleep(100); await expectNoColor("starred"); await s.type("\x1b"); await sleep(80);
  await s.type("F"); await sleep(100); await expectNoColor("feeds");
  await s.type("a"); await s.type("\r"); await sleep(60);            // empty Add → back, no status
  await s.type("e"); await sleep(60); await expectNoColor("feeds edit"); await s.type("\x1b"); await sleep(60);
  await s.type("d"); await sleep(60); await expectNoColor("feeds delete dialog"); await s.type("n"); await sleep(60);
  await s.type("\x1b"); await sleep(80);
  // Search prompt
  await s.type("S"); await sleep(100); await expectNoColor("search"); await s.type("\x1b"); await sleep(80); await s.type("\x1b"); await sleep(80);
  // Settings and one of its views
  await s.type(","); await sleep(100); await expectNoColor("settings");
  for (let i = 0; i < 9; i++) await s.type("j"); await s.type("\r"); await sleep(100); await expectNoColor("a settings view");
  await s.unmount();
}, 30000);

test("a feeds status message uses the theme's success color, so Mono shows none and Bubo shows green", async () => {
  const { FeedsScreen } = await import("../screens/feeds");
  const { ThemeProvider } = await import("../theme/context");
  const fetchers = { fetchFeed: async () => ({ feed: { title: "New", siteUrl: null, items: [] }, etag: null, lastModified: null }) as any, discoverFeeds: async () => [] };
  for (const [theme, expectColor] of [["mono", false], ["bubo", true]] as const) {
    const s = mountScreen(<ThemeProvider name={theme}><FeedsScreen db={db} userId={ME} onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} /></ThemeProvider>, { columns: 100, rows: 30 });
    await s.type("a"); await s.type("https://new.example/feed\r"); await sleep(120);
    expect(s.lastFrame()).toContain("✓ New");
    const tail = s.output().slice(-2000);
    if (expectColor) expect(tail).toContain("\x1b[32m"); else expect(tail).not.toMatch(COLOR);
    await s.unmount();
  }
});

test("the splash and About share one tagline", async () => {
  const splash = mountScreen(<Loading onDone={() => {}} />, { columns: 100, rows: 30 });
  expect(splash.lastFrame()).toContain("An irrationally minimal RSS reader for the terminal.");
  // The splash also says whose it is, on its own line beneath the tagline.
  const lines = splash.lastFrame().split("\n").map(l => l.trim());
  expect(lines).toContain("A Less Software product by George Mandis");
  expect(lines.indexOf("A Less Software product by George Mandis")).toBeGreaterThan(lines.indexOf("An irrationally minimal RSS reader for the terminal."));
  await splash.unmount();
  const s = mountScreen(<App db={db} userId={ME} />, { columns: 100, rows: 30 });
  await sleep(1200);
  await s.type(","); await sleep(100);                                                   // Settings
  for (let i = 0; i < 20; i++) { if (/>\s+About/.test(s.lastFrame())) break; await s.type("j"); }
  await s.type("\r"); await sleep(100);
  expect(s.lastFrame()).toContain("An irrationally minimal RSS reader for the terminal.");
  await s.unmount();
});
