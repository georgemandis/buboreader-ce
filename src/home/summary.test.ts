import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { homeSummary, feedsDelta, newSince } from "./summary";

let db: Database;
const now = new Date("2026-11-15T12:00:00Z");
const item = (guid: string, pubDate: string) => ({ guid, title: guid, link: `https://x/${guid}`, content: "", summary: "", pubDate, author: "", imageUrl: null });
beforeEach(() => {
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const a = q.addFeed(db, "u", "https://a.example/rss", "A feed", null);
  const b = q.addFeed(db, "u", "https://b.example/rss", "B feed", null);
  q.upsertFeedItems(db, a, [item("a1", "2026-11-15T11:00:00Z"), item("a2", "2026-11-14T09:00:00Z")]);
  q.upsertFeedItems(db, b, [item("b1", "2026-11-15T10:30:00Z")]);
  q.updateFeedMeta(db, a, { lastFetched: "2026-11-15T11:46:00.000Z" });
  q.updateFeedMeta(db, b, { lastFetched: "2026-11-15T10:00:00.000Z", lastError: "HTTP 503" });
  db.run("UPDATE subscriptions SET added_at = '2026-11-01 00:00:00' WHERE feed_id = ?", [a]);
  db.run("UPDATE subscriptions SET added_at = '2026-11-13 00:00:00' WHERE feed_id = ?", [b]);
});
afterEach(() => closeDatabase(db));

describe("home summary", () => {
  test("counts and the age of the newest fetch", () => {
    const b1 = (db.query("SELECT id FROM feed_items WHERE guid = 'b1'").get() as { id: number }).id;
    q.setStarred(db, "u", b1, true);
    expect(homeSummary(db, "u", now)).toEqual({ unread: 3, starred: 1, feeds: 2, refreshedAgo: "14m" });
  });
  test("feedsDelta lists failing feeds and feeds added in the last 7 days", () => {
    expect(feedsDelta(db, "u", now)).toEqual({ failing: [{ title: "B feed", error: "HTTP 503" }], added: ["B feed"] });
  });
  test("newSince counts unread posts published after the given time; null means none", () => {
    expect(newSince(db, "u", "2026-11-15 10:00:00")).toBe(2);
    expect(newSince(db, "u", "2026-11-14 00:00:00")).toBe(3);
    expect(newSince(db, "u", null)).toBe(0);
  });
});

describe("last TUI session", () => {
  test("migration 010 adds last_tui_at; readAndStampTuiSession returns the previous value and stamps now", () => {
    const cols = (db.query("PRAGMA table_info(users)").all() as { name: string }[]).map(c => c.name);
    expect(cols).toContain("last_tui_at");
    expect(q.readAndStampTuiSession(db, "u")).toBeNull();
    const first = (db.query("SELECT last_tui_at FROM users WHERE id = 'u'").get() as { last_tui_at: string }).last_tui_at;
    expect(first).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(q.readAndStampTuiSession(db, "u")).toBe(first);
  });
});
