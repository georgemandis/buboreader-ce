import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { PostsScreen } from "./posts";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  const item = (guid: string, title: string, day: number) => ({ guid, title, link: `https://x/${guid}`, content: `<p>${title}</p>`, summary: "", pubDate: `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`, author: "" });
  q.upsertFeedItems(db, f, [item("a", "Apple Q2 Results", 3), item("b", "Apple Vision", 2), item("c", "Banksy in London", 1)] as any);
});
afterEach(() => closeDatabase(db));

describe("saved searches: queries", () => {
  test("save, list (with unread counts), and delete", () => {
    const id = q.saveFilter(db, "u", "Apple stuff", "apple -vision");
    expect(q.listSavedFilters(db, "u")).toEqual([{ id, name: "Apple stuff", query: "apple -vision", kind: "search", position: 1 }]);
    expect(q.getSavedFilterCounts(db, "u")).toEqual([{ id, unreadCount: 1 }]);
    q.deleteSavedFilter(db, "u", id);
    expect(q.listSavedFilters(db, "u")).toEqual([]);
  });
  test("saving the same name again replaces the query", () => {
    q.saveFilter(db, "u", "Apple", "apple");
    q.saveFilter(db, "u", "Apple", "apple -vision");
    expect(q.listSavedFilters(db, "u").map(f => f.query)).toEqual(["apple -vision"]);
  });
});

describe("saved searches: Posts screen", () => {
  test("S with an active filter prompts for a name and saves it", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await s.type("/apple\r");
    await s.type("S");
    expect(s.lastFrame()).toContain("Save search as:");
    await s.type("Fruit\r");
    expect(q.listSavedFilters(db, "u")).toEqual([{ id: expect.any(Number), name: "Fruit", query: "apple", kind: "search", position: 1 }]);
    expect(s.lastFrame()).toContain('Saved "Fruit"');
    await s.unmount();
  });
  test("S without a filter explains itself", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await s.type("S");
    expect(s.lastFrame()).toContain("Type / to filter first");
    expect(q.listSavedFilters(db, "u")).toEqual([]);
    await s.unmount();
  });
  test("opens with an initial filter query applied", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} initialFilterQuery="banksy" />);
    expect(s.lastFrame()).toContain("Banksy in London");
    expect(s.lastFrame()).not.toContain("Apple Vision");
    await s.unmount();
  });
});
