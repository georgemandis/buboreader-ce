import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { App } from "../app";
import { SettingsScreen } from "./settings";
import { readUntitledMode } from "../app-settings";
import { mountScreen } from "../test/ink-harness";

let db: Database;
const ME = "AAAAAAAAfp";
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, ME); });
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const goTo = async (s: { lastFrame: () => string; type: (k: string) => Promise<void> }, label: RegExp) => { for (let i = 0; i < 20 && !label.test(s.lastFrame()); i++) await s.type("j"); };

test("Settings has an Untitled posts row under Appearance; Enter switches it and the choice is kept", async () => {
  const s = mountScreen(<App db={db} userId={ME} />, { columns: 120, rows: 40 });
  await sleep(1200);
  await s.type(","); await sleep(150);
  expect(s.lastFrame()).toContain("Untitled posts: (untitled)");
  await goTo(s, />\s+Untitled posts:/);
  expect(s.lastFrame()).toContain("What a post with no title shows in lists and the reader.");
  await s.type("\r"); await sleep(60);
  expect(s.lastFrame()).toContain("Untitled posts: start of the text");
  expect(readUntitledMode(db, ME)).toBe("text");
  await s.type("\r"); await sleep(60);
  expect(s.lastFrame()).toContain("Untitled posts: (untitled)");
  expect(readUntitledMode(db, ME)).toBe("label");
  await s.unmount();
});

test("Stats groups its counts with commas and says when the account began", async () => {
  db.run("UPDATE users SET member_since = '2026-01-10 09:00:00' WHERE id = ?", [ME]);
  const feed = q.addFeed(db, ME, "https://a.example/feed", "A feed", null);
  const insert = db.prepare("INSERT INTO feed_items (feed_id, guid, title, link, pub_date) VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)");
  db.transaction(() => { for (let i = 0; i < 1234; i++) insert.run(feed, `g${i}`, `Post ${i}`, `https://a.example/${i}`); })();
  const s = mountScreen(<SettingsScreen db={db} userId={ME} onBack={() => {}} onUpdate={async () => {}} />, { columns: 120, rows: 40 });
  await goTo(s, />\s+Stats/);
  await s.type("\r");
  const f = s.lastFrame();
  expect(f).toContain("Posts: 1,234");
  expect(f).toContain("Unread: 1,234");
  expect(f).toContain("Feeds: 1");
  expect(f).toContain("Member since: 2026-01-10");
  await s.unmount();
});
