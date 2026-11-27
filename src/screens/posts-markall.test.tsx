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
const unreadTitles = () => q.getUserPostList(db, "u", { filter: "unread" }).map(p => p.title);

describe("Shift+M marks all visible posts read", () => {
  test("asks first, then marks only the filtered posts", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await s.type("/apple\r");
    await s.type("M");
    expect(s.lastFrame()).toContain("Mark 2 posts as read?");
    expect(unreadTitles().length).toBe(3);          // nothing yet
    await s.type("y");
    expect(unreadTitles()).toEqual(["Banksy in London"]);
    await s.unmount();
  });
  test("n cancels and nothing changes", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await s.type("M");
    expect(s.lastFrame()).toContain("Mark 3 posts as read?");
    await s.type("n");
    expect(s.lastFrame()).not.toContain("as read?");
    expect(unreadTitles().length).toBe(3);
    await s.unmount();
  });
});
