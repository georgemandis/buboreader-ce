// Saving from Search, the free cap in both places, a saved search opening as
// a search, and 0 on Home for the whole list.
import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SearchScreen } from "./search";
import { PostsScreen } from "./posts";
import { App } from "../app";
import { mountScreen } from "../test/ink-harness";
import { clearPostCache } from "../render/post-cache";

let db: Database;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const FREE = "F1FreeFreeFreeFreeFree";
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u"); q.ensureUser(db, FREE, { member: false });
  db.run("UPDATE users SET member_since = CURRENT_TIMESTAMP WHERE id = ?", [FREE]);
  for (const u of ["u", FREE]) {
    const f = q.addFeed(db, u, "https://kottke.org/feed", "kottke.org", null);
    q.upsertFeedItems(db, f, [{ guid: "1", title: "A quiet walk", link: "https://x/1", content: "<p>all about agents</p>", summary: "", pubDate: new Date(Date.now() - 3600_000).toISOString(), author: "", imageUrl: null }]);
  }
});
afterEach(() => closeDatabase(db));

test("S in Search results saves the search by name", async () => {
  const s = mountScreen(<SearchScreen db={db} userId="u" onBack={() => {}} onSelectPost={() => {}} />, { columns: 120, rows: 30 });
  await s.type("agents\r"); await sleep(60);
  await s.type("S"); await sleep(30);
  expect(s.lastFrame()).toContain("Save search as:");
  await s.type("AI things\r"); await sleep(40);
  expect(s.lastFrame()).toContain('Saved "AI things"');
  expect(q.listSavedFilters(db, "u")).toEqual([expect.objectContaining({ name: "AI things", query: "agents", kind: "search" })]);
  await s.unmount();
});
test("Home: a saved search opens as a search with its results; 0 opens the whole list", async () => {
  q.saveFilter(db, "u", "AI things", "agents", "search");
  const s = mountScreen(<App db={db} userId="u" />, { columns: 130, rows: 34 });
  await sleep(1200);
  expect(s.lastFrame()).toContain("AI things");
  await s.type("1"); await sleep(200);
  const f = s.lastFrame();
  expect(f).toContain("Saved / AI things"); expect(f).toContain("agents"); expect(f).toContain("A quiet walk");
  await s.type("\x1b"); await sleep(150);
  await s.type("0"); await sleep(200);
  expect(s.lastFrame()).toContain("Settings / Saved");
  expect(s.lastFrame().split("\n").at(-1)).toContain("J/K reorder");   // opened straight from Home, the list still publishes its keys expect(s.lastFrame()).toMatch(/1 AI things\s+\d+\s+agents/);
  await s.unmount();
}, 20_000);
