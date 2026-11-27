import { test, expect, beforeEach, afterEach, mock } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SavedFiltersView } from "./saved-filters-view";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => {
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", null);
  q.upsertFeedItems(db, f, [{ guid: "a", title: "Rust 1.92 released", link: "https://x/a", content: "<p>a</p>", summary: "", pubDate: "2026-01-03T00:00:00Z", author: "" }] as any);
  q.saveFilter(db, "u", "Rust things", "rust");
  q.saveFilter(db, "u", "Long reads", "-weeknotes category:ideas");
});
afterEach(() => closeDatabase(db));

test("lists name, unread count and query; Enter opens; x then y deletes after a dialog", async () => {
  const onOpen = mock(() => {});
  const s = mountScreen(<SavedFiltersView db={db} userId="u" onOpen={onOpen} onBack={() => {}} />, { columns: 100, rows: 30 });
  const f = s.lastFrame();
  expect(f).toMatch(/>\s+Starred\s+0 starred\s+is:starred/);                 // the pinned built-in view
  expect(f).toMatch(/1 Rust things\s+1\s+rust/);
  expect(f).toMatch(/2 Long reads\s+0\s+-weeknotes category:ideas/);
  await s.type("j"); await s.type("\r");
  expect(onOpen).toHaveBeenCalledWith(expect.objectContaining({ query: "rust" }));
  await s.type("j"); await s.type("x");
  expect(s.lastFrame()).toContain('Delete saved search "Long reads"?');
  await s.type("y");
  expect(q.listSavedFilters(db, "u").map(x => x.name)).toEqual(["Rust things"]);
  expect(s.lastFrame()).not.toContain("Long reads");
  await s.unmount();
});

test("empty state and Esc", async () => {
  q.deleteSavedFilter(db, "u", q.listSavedFilters(db, "u")[0].id);
  q.deleteSavedFilter(db, "u", q.listSavedFilters(db, "u")[0].id);
  const onBack = mock(() => {});
  const s = mountScreen(<SavedFiltersView db={db} userId="u" onOpen={() => {}} onBack={onBack} />, { columns: 100, rows: 30 });
  expect(s.lastFrame()).toContain("Nothing saved yet. Press S on a / filter in Posts, or on a search's results.");
  expect(s.lastFrame()).toContain("Starred");                               // the pinned row stays
  await s.type("\x1b");
  expect(onBack).toHaveBeenCalled();
  await s.unmount();
});
