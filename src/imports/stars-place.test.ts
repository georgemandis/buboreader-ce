import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { importedStarsFeed, isLocalFeed, IMPORTED_STARS } from "./stars-place";
import { fetchableFeeds, fetchableForUser } from "../feeds/schedule";
import { runCli } from "../cli";

// Stars brought from another reader whose feed this reader does not follow
// live in one place of their own: a feed per reader that is never fetched.
let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "a"); q.ensureUser(db, "b"); });
afterEach(() => closeDatabase(db));

test("each reader gets their own, made once and found again", () => {
  const a1 = importedStarsFeed(db, "a"), a2 = importedStarsFeed(db, "a"), b = importedStarsFeed(db, "b");
  expect(a1).toBe(a2);
  expect(b).not.toBe(a1);
  const sub = q.getUserSubscriptions(db, "a").find(s => s.feedId === a1)!;
  expect(sub.title).toBe(IMPORTED_STARS);
  expect(isLocalFeed(sub.url)).toBe(true);
  expect(isLocalFeed("https://example.com/feed")).toBe(false);
});

test("it is never fetched, by the worker or by update", () => {
  importedStarsFeed(db, "a");
  q.addFeed(db, "a", "https://example.com/feed", "Example", null);
  expect(fetchableFeeds(db).map(f => f.url)).toEqual(["https://example.com/feed"]);
  expect(fetchableForUser(db, "a").map(f => f.url)).toEqual(["https://example.com/feed"]);
});

test("an OPML export leaves it out: no other reader could subscribe to it", async () => {
  importedStarsFeed(db, "a");
  q.addFeed(db, "a", "https://example.com/feed", "Example", null);
  const opml = await runCli(db, "a", ["export"]) as string;
  expect(opml).toContain("https://example.com/feed");
  expect(opml).not.toContain("bubo:");
});

test("a post starred there shows in the reader's Starred list", () => {
  const feed = importedStarsFeed(db, "a");
  q.upsertFeedItems(db, feed, [{ guid: "https://old.example/post", title: "An old favourite", link: "https://old.example/post", content: "<p>x</p>", summary: "", pubDate: "2019-05-01T00:00:00.000Z", author: null, imageUrl: null }] as any);
  const id = (db.query("SELECT id FROM feed_items WHERE feed_id = ?").get(feed) as { id: number }).id;
  q.setStarred(db, "a", id, true);
  expect(q.getUserPostList(db, "a", { filter: "starred" }).map(p => p.title)).toEqual(["An old favourite"]);
  expect(q.getUserPostList(db, "b", { filter: "starred" })).toEqual([]);
});
