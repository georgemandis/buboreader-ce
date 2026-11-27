import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { PostsScreen } from "./posts";
import { mountScreen } from "../test/ink-harness";

let db: Database;
let ids: number[];
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  const item = (guid: string, title: string, day: number) => ({ guid, title, link: `https://x/${guid}`, content: `<p>${title} body</p>`, summary: "", pubDate: `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`, author: "" });
  q.upsertFeedItems(db, f, [item("a", "Alpha", 3), item("b", "Bravo", 2), item("c", "Charlie", 1)] as any);
  ids = q.getUserPostList(db, "u", { filter: "unread" }).map(p => p.id);
});
afterEach(() => closeDatabase(db));
const isRead = (id: number) => q.getUserPostList(db, "u", { filter: "all" }).find(p => p.id === id)!.read === 1;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const openedAt = (id: number) => (db.query("SELECT opened_at FROM user_item_state WHERE user_id = 'u' AND item_id = ?").get(id) as any)?.opened_at ?? null;

describe("auto mark-read after lingering", () => {
  test("off by default: lingering on a post leaves it unread", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await sleep(250);
    expect(isRead(ids[0])).toBe(false);
    await s.unmount();
  });
  test("marks the selected post read after the linger delay, and keeps it in the list", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} autoReadMs={120} />);
    await s.type("j");                    // Bravo
    await sleep(250);
    expect(isRead(ids[1])).toBe(true);
    expect(s.lastFrame()).toContain("Bravo");   // not yanked out from under the reader
    await s.unmount();
  });
  test("moving on before the delay does not mark the post read", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} autoReadMs={200} />);
    await s.type("j");                    // Bravo at ~0ms
    await sleep(80);
    await s.type("j");                    // Charlie at ~80ms (+60ms harness tick)
    await sleep(80);
    expect(isRead(ids[1])).toBe(false);   // Bravo never reached 200ms
    expect(isRead(ids[2])).toBe(false);   // Charlie has not reached 200ms yet
    await sleep(200);
    expect(isRead(ids[2])).toBe(true);
    await s.unmount();
  });
});

describe("opened_at stamping", () => {
  test("the linger marks read but does not stamp opened_at (only an explicit open counts as opened)", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} autoReadMs={120} />);
    await sleep(250);
    expect(isRead(ids[0])).toBe(true);
    expect(openedAt(ids[0])).toBeNull();
    await s.unmount();
  });
  test("Enter stamps opened_at; Shift+M mark-all and m do not", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await s.type("\r");
    expect(openedAt(ids[0])).not.toBeNull();
    await s.type("m");                                  // marks whichever post is now selected, without opening it
    expect(ids.filter(id => isRead(id) && openedAt(id) === null).length).toBe(1);
    await s.type("M"); await s.type("y");               // mark all visible
    expect(ids.every(isRead)).toBe(true);
    expect(ids.filter(id => openedAt(id) !== null)).toEqual([ids[0]]);
    await s.unmount();
  });
});
