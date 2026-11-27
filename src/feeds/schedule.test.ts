import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { fetchableFeeds, fetchableForUser } from "./schedule";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));
const now = new Date("2026-11-26T12:00:00Z");

test("fetchableFeeds: every feed someone reads that fetch health allows, with what a cadence rule needs", () => {
  const ok = q.addFeed(db, "u", "https://ok.example/rss", "Ok", null);
  const off = q.addFeed(db, "u", "https://off.example/rss", "Off", null);
  db.run("UPDATE feeds SET fetch_state = 'disabled' WHERE id = ?", [off]);
  db.run("UPDATE feeds SET last_fetched = '2026-11-26T11:00:00.000Z' WHERE id = ?", [ok]);
  expect(fetchableFeeds(db, now)).toEqual([{ id: ok, url: "https://ok.example/rss", etag: null, lastModified: null, lastFetched: "2026-11-26T11:00:00.000Z", fetchState: "live" }]);
});

test("a feed nobody reads, or that its only reader paused, is not fetched", () => {
  const f = q.addFeed(db, "u", "https://a.example/rss", "A", null);
  db.run("UPDATE subscriptions SET paused = 1 WHERE feed_id = ?", [f]);
  expect(fetchableFeeds(db, now)).toEqual([]);
});

test("one reader's fetchable feeds are the same feeds, without the cadence facts", () => {
  q.addFeed(db, "u", "https://a.example/rss", "A", null);
  q.addFeed(db, "u", "https://b.example/rss", "B", null);
  const plain = fetchableFeeds(db, now).map(({ lastFetched: _l, fetchState: _s, ...rest }) => rest);
  expect(fetchableForUser(db, "u", now)).toEqual(plain);
});
