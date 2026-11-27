import { test, expect, beforeEach, afterEach } from "bun:test";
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
  q.upsertFeedItems(db, f, [{ guid: "a", title: "Apple Q2 Results", link: "https://x/a", content: "<p>body</p>", summary: "", pubDate: "2026-01-03T00:00:00Z", author: "" }] as any);
});
afterEach(() => closeDatabase(db));

test("resizing the terminal re-lays out the screen (split pane → single pane and back)", async () => {
  const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />, { columns: 120, rows: 30 });
  expect(s.lastFrame()).toContain("│");           // wide: split pane with divider
  await s.resize(60, 20);
  expect(s.lastFrame()).not.toContain("│");       // narrow: single pane
  await s.resize(120, 30);
  expect(s.lastFrame()).toContain("│");
  await s.unmount();
});
