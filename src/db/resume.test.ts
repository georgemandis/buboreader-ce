// The version a member last saw and the post to resume on
// after a drained deploy.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "./database";
import * as q from "./queries";
import { migrations } from "./schema";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));

test("users carry last_version and resume_post_id, and the schema is at its latest version", () => {
  const cols = (db.query("PRAGMA table_info(users)").all() as { name: string }[]).map(c => c.name);
  expect(cols).toEqual(expect.arrayContaining(["last_version", "resume_post_id"]));
  expect((db.query("SELECT MAX(version) v FROM schema_version").get() as { v: number }).v).toBe(migrations.length);
});
test("readAndStampVersion returns the previous version and stamps the new one", () => {
  expect(q.readAndStampVersion(db, "u", "0.17.0")).toBeNull();
  expect(q.readAndStampVersion(db, "u", "0.17.0")).toBe("0.17.0");
  expect(q.readAndStampVersion(db, "u", "0.17.1")).toBe("0.17.0");
});
test("setResumePost / takeResumePost: taken once, then null; null clears", () => {
  expect(q.takeResumePost(db, "u")).toBeNull();
  q.setResumePost(db, "u", 42);
  expect(q.takeResumePost(db, "u")).toBe(42);
  expect(q.takeResumePost(db, "u")).toBeNull();
  q.setResumePost(db, "u", 7); q.setResumePost(db, "u", null);
  expect(q.takeResumePost(db, "u")).toBeNull();
});
test("getUserPost returns the list row shape for one post, null when it is gone or not the user's", () => {
  const feedId = q.addFeed(db, "u", "https://x.test/feed", "X", null);
  q.upsertFeedItems(db, feedId, [{ guid: "g1", title: "One", link: "https://x.test/1", content: "", summary: "", pubDate: "2026-11-22T00:00:00Z", author: null, imageUrl: null }]);
  const id = (db.query("SELECT id FROM feed_items WHERE guid = 'g1'").get() as { id: number }).id;
  q.setRead(db, "u", id, true, { opened: false });
  const row = q.getUserPost(db, "u", id)!;
  expect(row).toMatchObject({ id, title: "One", read: 1, starred: 0, feedTitle: "X" });
  expect(q.getUserPost(db, "u", 999999)).toBeNull();
  q.ensureUser(db, "other");
  expect(q.getUserPost(db, "other", id)).toBeNull();
});
