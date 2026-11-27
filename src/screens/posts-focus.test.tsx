import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { PostsScreen } from "./posts";
import { mountScreen } from "../test/ink-harness";

let db: Database; let ids: number[];
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  const item = (guid: string, title: string, day: number) => ({ guid, title, link: `https://x/${guid}`, content: `<p>${title} body text</p>`, summary: "", pubDate: `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`, author: "" });
  q.upsertFeedItems(db, f, [item("a", "Alpha", 3), item("b", "Bravo", 2), item("c", "Charlie", 1)] as any);
  ids = q.getUserPostList(db, "u", { filter: "unread" }).map(p => p.id);
});
afterEach(() => closeDatabase(db));
const openedAt = (id: number) => (db.query("SELECT opened_at FROM user_item_state WHERE user_id = 'u' AND item_id = ?").get(id) as any)?.opened_at ?? null;

test("focus layout at 120 columns: list only, Enter opens the reader and stamps the open, Esc returns to the same row", async () => {
  const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} layout="focus" />, { columns: 120, rows: 30 });
  let f = s.lastFrame();
  expect(f).not.toContain("│"); expect(f).toContain("Alpha"); expect(f).not.toContain("body text");
  await s.type("j"); await s.type("\r");
  f = s.lastFrame();
  expect(f).toContain("2/3"); expect(f).toContain("Bravo body text"); expect(f).toContain("Posts");
  expect(openedAt(ids[1])).not.toBeNull();
  await s.type("n");
  expect(s.lastFrame()).toContain("3/3"); expect(openedAt(ids[2])).not.toBeNull();
  await s.type("\x1b");
  f = s.lastFrame();
  expect(f).not.toContain("body text"); expect(f).toContain("Charlie");
  await s.type("\r");                                   // the cursor stayed on the post being read
  expect(s.lastFrame()).toContain("3/3");
  await s.unmount();
});
test("narrow terminal uses the focus reader with the strip even in panes layout", async () => {
  const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} layout="panes" />, { columns: 60, rows: 24 });
  expect(s.lastFrame()).not.toContain("body text");
  await s.type("\r");
  expect(s.lastFrame()).toContain("1/3"); expect(s.lastFrame()).toContain("Alpha body text");
  await s.type("\x1b");
  expect(s.lastFrame()).not.toContain("body text");
  await s.unmount();
});

test("s and m in the focus reader keep the sequence and the current post", async () => {
  const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} layout="focus" />, { columns: 120, rows: 30 });
  await s.type("\r");                                   // Alpha, 1/3
  await s.type("s");
  let f = s.lastFrame();
  expect(f).toContain("1/3"); expect(f).toContain("Alpha body text");
  expect((db.query("SELECT starred FROM user_item_state WHERE user_id = 'u' AND item_id = ?").get(ids[0]) as any).starred).toBe(1);
  await s.type("m");                                     // toggles Alpha back to unread
  f = s.lastFrame(); expect(f).toContain("1/3"); expect(f).toContain("Alpha body text");
  await s.type("n"); expect(s.lastFrame()).toContain("Bravo body text");
  await s.unmount();
});
test("unstarring the last starred post in the reader does not strand the screen; Esc still works", async () => {
  q.setStarred(db, "u", ids[2], true);
  const onBack = (() => { let n = 0; const fn = () => { n++; }; (fn as any).count = () => n; return fn; })();
  const s = mountScreen(<PostsScreen db={db} userId="u" filter="starred" onBack={onBack} layout="focus" />, { columns: 120, rows: 30 });
  await s.type("\r");
  expect(s.lastFrame()).toContain("1/1");
  await s.type("s");                                     // unstar while reading
  expect(s.lastFrame()).toContain("Charlie body text");  // still reading it
  await s.type("\x1b");
  expect(s.lastFrame()).not.toContain("body text");
  await s.type("\x1b");
  expect((onBack as any).count()).toBe(1);
  await s.unmount();
});
test("resizing wide while reading in a narrow terminal returns to two panes with keys working", async () => {
  const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} layout="panes" />, { columns: 60, rows: 24 });
  await s.type("\r");
  expect(s.lastFrame()).toContain("1/3");
  await s.resize(120, 30);
  expect(s.lastFrame()).toContain("│");
  await s.type("j");
  expect(s.lastFrame()).toContain("Bravo body text");    // the article pane follows the selection
  await s.unmount();
});
