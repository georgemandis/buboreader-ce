// One kind of saved thing (a search), in an order the reader chooses: the
// first nine get Home's 1 to 9.
import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SavedFiltersView } from "../components/saved-filters-view";
import { PostsScreen } from "./posts";
import { mountScreen } from "../test/ink-harness";
import { clearPostCache } from "../render/post-cache";

let db: Database;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
beforeEach(() => { clearPostCache(); db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));
const names = () => q.listSavedFilters(db, "u").map(f => f.name);

test("new saves go to the end; moving swaps neighbours and stops at the ends", () => {
  const a = q.saveFilter(db, "u", "a", "x"); const b = q.saveFilter(db, "u", "b", "y"); const c = q.saveFilter(db, "u", "c", "z");
  expect(names()).toEqual(["a", "b", "c"]);
  expect(q.listSavedFilters(db, "u").every(f => f.kind === "search")).toBe(true);
  expect(q.moveSaved(db, "u", c, -1)).toBe(true); expect(names()).toEqual(["a", "c", "b"]);
  expect(q.moveSaved(db, "u", c, -1)).toBe(true); expect(names()).toEqual(["c", "a", "b"]);
  expect(q.moveSaved(db, "u", c, -1)).toBe(false); expect(names()).toEqual(["c", "a", "b"]);
  expect(q.moveSaved(db, "u", a, 1)).toBe(true); expect(names()).toEqual(["c", "b", "a"]);
  expect(q.moveSaved(db, "u", a, 1)).toBe(false);
  q.saveFilter(db, "u", "b", "changed");                    // saving over a name keeps its place
  expect(names()).toEqual(["c", "b", "a"]);
  q.deleteSavedFilter(db, "u", b); q.saveFilter(db, "u", "d", "w");
  expect(names()).toEqual(["c", "a", "d"]);
  q.ensureUser(db, "v"); q.saveFilter(db, "v", "theirs", "q");
  expect(q.moveSaved(db, "u", (q.listSavedFilters(db, "v")[0]!).id, 1)).toBe(false);   // not yours to move
});
test("Settings → Saved: rows carry their Home key; K and J move the one under the cursor", async () => {
  for (const n of ["alpha", "beta", "gamma"]) q.saveFilter(db, "u", n, n);
  const opened: any[] = [];
  const s = mountScreen(<SavedFiltersView db={db} userId="u" onOpen={f => opened.push(f)} onBack={() => {}} />, { columns: 100, rows: 30 });
  const f = s.lastFrame();
  expect(f).toContain("K and J move the row under the cursor, and x removes it. The first nine are 1 to 9 on Home.");
  expect(f).toMatch(/1\s+alpha/); expect(f).toMatch(/2\s+beta/); expect(f).toMatch(/3\s+gamma/);
  await s.type("j"); await s.type("j"); await s.type("j");   // past Starred, alpha, beta: on gamma
  await s.type("K"); await sleep(30);
  expect(names()).toEqual(["alpha", "gamma", "beta"]);
  expect(s.lastFrame()).toMatch(/>\s+2\s+gamma/);            // the cursor follows the row
  await s.type("K"); await s.type("K"); await sleep(30);     // to the top, then no further (Starred stays pinned)
  expect(names()).toEqual(["gamma", "alpha", "beta"]);
  await s.type("J"); await sleep(30);
  expect(names()).toEqual(["alpha", "gamma", "beta"]);
  await s.type("\r");
  expect(opened).toEqual([expect.objectContaining({ query: "gamma" })]);
  await s.unmount();
});
test("S on a / filter in Posts saves a search", async () => {
  const f = q.addFeed(db, "u", "https://k/f", "kottke", null);
  q.upsertFeedItems(db, f, [{ guid: "1", title: "A walk", link: "l", content: "", summary: "", pubDate: new Date().toISOString(), author: "", imageUrl: null }]);
  const s = mountScreen(<PostsScreen db={db} userId="u" filter="all" onBack={() => {}} />, { columns: 120, rows: 30 });
  await sleep(60); await s.type("/walk\r"); await s.type("S"); await s.type("Walks\r"); await sleep(40);
  expect(q.listSavedFilters(db, "u")).toEqual([expect.objectContaining({ name: "Walks", query: "walk", kind: "search", position: 1 })]);
  expect(s.lastFrame()).toContain('Saved "Walks"');
  await s.unmount();
});
