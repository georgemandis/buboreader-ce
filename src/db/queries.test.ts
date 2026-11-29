import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { openDatabase, closeDatabase } from "./database";
import * as q from "./queries";
import { getPostsForExport, ensureUser, addFeed, setStarred, setRead } from "./queries";
import { Database } from "bun:sqlite";
import { unlinkSync } from "fs";

const TEST_DB = "/tmp/bubo-queries-test.db";

describe("queries", () => {
  let db: Database;

  beforeEach(() => {
    db = openDatabase(TEST_DB);
    q.ensureUser(db, "testuser");
  });

  afterEach(() => {
    closeDatabase(db);
    try { unlinkSync(TEST_DB); } catch {}
    try { unlinkSync(TEST_DB + "-wal"); } catch {}
    try { unlinkSync(TEST_DB + "-shm"); } catch {}
  });

  it("creates a user", () => {
    const user = db.query("SELECT id FROM users WHERE id = ?").get("testuser") as { id: string } | null;
    expect(user).not.toBeNull();
    expect(user!.id).toBe("testuser");
  });

  it("adds a feed and subscribes", () => {
    const feedId = q.addFeed(db, "testuser", "https://example.com/feed.xml", "Example", "https://example.com");
    expect(feedId).toBeGreaterThan(0);

    const subs = q.getUserSubscriptions(db, "testuser");
    expect(subs).toHaveLength(1);
    expect(subs[0].url).toBe("https://example.com/feed.xml");
    expect(subs[0].category).toBe("uncategorized");
  });

  it("skips duplicate subscriptions", () => {
    q.addFeed(db, "testuser", "https://example.com/feed.xml", "Example", null);
    q.addFeed(db, "testuser", "https://example.com/feed.xml", "Example", null);
    const subs = q.getUserSubscriptions(db, "testuser");
    expect(subs).toHaveLength(1);
  });

  it("removes a subscription", () => {
    q.addFeed(db, "testuser", "https://example.com/feed.xml", "Example", null);
    q.removeFeed(db, "testuser", "https://example.com/feed.xml");
    const subs = q.getUserSubscriptions(db, "testuser");
    expect(subs).toHaveLength(0);
  });

  it("stores and retrieves feed items", () => {
    const feedId = q.addFeed(db, "testuser", "https://example.com/feed.xml", "Example", null);
    q.upsertFeedItems(db, feedId, [
      { guid: "1", title: "Post One", link: "https://example.com/1", content: "<p>Hello</p>", summary: "Hello", pubDate: "2025-01-01T00:00:00Z", author: "Test", imageUrl: null },
      { guid: "2", title: "Post Two", link: "https://example.com/2", content: "<p>World</p>", summary: "World", pubDate: "2025-01-02T00:00:00Z", author: "Test", imageUrl: null },
    ]);

    const posts = q.getUserPosts(db, "testuser", { filter: "unread" });
    expect(posts).toHaveLength(2);
    expect(posts[0].title).toBe("Post Two"); // newest first
  });

  it("marks read and starred", () => {
    const feedId = q.addFeed(db, "testuser", "https://example.com/feed.xml", "Example", null);
    q.upsertFeedItems(db, feedId, [
      { guid: "1", title: "Post", link: "https://example.com/1", content: "", summary: "", pubDate: "2025-01-01T00:00:00Z", author: "", imageUrl: null },
    ]);

    const posts = q.getUserPosts(db, "testuser", { filter: "all" });
    const itemId = posts[0].id;

    q.setRead(db, "testuser", itemId, true);
    q.setStarred(db, "testuser", itemId, true);

    const updated = q.getUserPosts(db, "testuser", { filter: "all" });
    expect(updated[0].read).toBe(1);
    expect(updated[0].starred).toBe(1);

    const unread = q.getUserPosts(db, "testuser", { filter: "unread" });
    expect(unread).toHaveLength(0);

    const starred = q.getUserPosts(db, "testuser", { filter: "starred" });
    expect(starred).toHaveLength(1);
  });

  it("searches posts via FTS", () => {
    const feedId = q.addFeed(db, "testuser", "https://example.com/feed.xml", "Example", null);
    q.upsertFeedItems(db, feedId, [
      { guid: "1", title: "Rust Async Programming", link: "https://example.com/1", content: "Learn about futures", summary: "", pubDate: "2025-01-01T00:00:00Z", author: "", imageUrl: null },
      { guid: "2", title: "Cooking Pasta", link: "https://example.com/2", content: "Boil water first", summary: "", pubDate: "2025-01-02T00:00:00Z", author: "", imageUrl: null },
    ]);

    const results = q.searchPosts(db, "testuser", "rust");
    expect(results).toHaveLength(1);
    expect(results[0].title).toBe("Rust Async Programming");
  });

  it("gets user stats", () => {
    const feedId = q.addFeed(db, "testuser", "https://example.com/feed.xml", "Example", null);
    q.upsertFeedItems(db, feedId, [
      { guid: "1", title: "Post", link: "https://example.com/1", content: "", summary: "", pubDate: "2025-01-01T00:00:00Z", author: "", imageUrl: null },
    ]);

    const stats = q.getUserStats(db, "testuser");
    expect(stats.feedCount).toBe(1);
    expect(stats.postCount).toBe(1);
    expect(stats.unreadCount).toBe(1);
  });

  it("gets categories for a user", () => {
    q.addFeed(db, "testuser", "https://a.com/feed.xml", "A", null, "tech");
    q.addFeed(db, "testuser", "https://b.com/feed.xml", "B", null, "blogs");

    const categories = q.getUserCategories(db, "testuser");
    expect(categories).toContain("tech");
    expect(categories).toContain("blogs");
  });
});

describe("upsertFeedItems content_md", () => {
  it("stores pre-converted markdown for new items", () => {
    const db = openDatabase(":memory:");
    db.run("INSERT INTO feeds (id, url, title) VALUES (1, 'https://f.com/rss', 'F')");
    q.upsertFeedItems(db, 1, [{
      guid: "g1", title: "T", link: "https://f.com/p",
      content: "<p>Hello <b>world</b></p>", summary: "",
      pubDate: "2026-07-01", author: "", imageUrl: null,
    }]);
    const row = db.query("SELECT content_md as md FROM feed_items WHERE guid = 'g1'").get() as { md: string };
    expect(row.md).toContain("Hello **world**");
  });

  it("does not re-convert existing items", () => {
    const db = openDatabase(":memory:");
    db.run("INSERT INTO feeds (id, url, title) VALUES (1, 'https://f.com/rss', 'F')");
    const item = {
      guid: "g1", title: "T", link: "https://f.com/p",
      content: "<p>one</p>", summary: "", pubDate: "2026-07-01", author: "", imageUrl: null,
    };
    q.upsertFeedItems(db, 1, [item]);
    db.run("UPDATE feed_items SET content_md = 'sentinel' WHERE guid = 'g1'");
    q.upsertFeedItems(db, 1, [item]); // second run must skip (INSERT OR IGNORE semantics preserved)
    const row = db.query("SELECT content_md as md FROM feed_items WHERE guid = 'g1'").get() as { md: string };
    expect(row.md).toBe("sentinel");
  });
});

function seedExportDb() {
  const db = openDatabase(":memory:");
  ensureUser(db, "u1");
  const f1 = addFeed(db, "u1", "https://df.net/rss", "Daring Fireball", "https://df.net");
  const f2 = addFeed(db, "u1", "https://blog.com/rss", "Some Blog", "https://blog.com");
  db.run(`INSERT INTO feed_items (id, feed_id, guid, title, link, content, summary, pub_date)
          VALUES (1, ?, 'a', 'Old DF', 'https://df.net/1', '<p>old</p>', '', '2026-06-01T10:00:00')`, [f1]);
  db.run(`INSERT INTO feed_items (id, feed_id, guid, title, link, content, summary, pub_date)
          VALUES (2, ?, 'b', 'Today DF', 'https://df.net/2', '<p>new</p>', '', datetime('now'))`, [f1]);
  db.run(`INSERT INTO feed_items (id, feed_id, guid, title, link, content, summary, pub_date)
          VALUES (3, ?, 'c', 'Today Blog', 'https://blog.com/1', '<p>blog</p>', '', datetime('now'))`, [f2]);
  return db;
}

describe("getPostsForExport", () => {
  it("defaults to today's posts", () => {
    const db = seedExportDb();
    const posts = getPostsForExport(db, "u1", {});
    expect(posts.map(p => p.title).sort()).toEqual(["Today Blog", "Today DF"]);
    expect(posts[0].content.length).toBeGreaterThan(0); // full content present
  });

  it("--since includes older posts", () => {
    const db = seedExportDb();
    const posts = getPostsForExport(db, "u1", { since: "2026-06-01" });
    expect(posts).toHaveLength(3);
  });

  it("--feed filters by title substring, still today-scoped", () => {
    const db = seedExportDb();
    const posts = getPostsForExport(db, "u1", { feed: "fireball" });
    expect(posts.map(p => p.title)).toEqual(["Today DF"]);
  });

  it("--feed with an address matches that feed exactly", () => {
    const db = seedExportDb();
    expect(getPostsForExport(db, "u1", { feed: "https://df.net/rss" }).map(p => p.title)).toEqual(["Today DF"]);
    expect(getPostsForExport(db, "u1", { feed: " https://blog.com/rss " }).map(p => p.title)).toEqual(["Today Blog"]);
    expect(getPostsForExport(db, "u1", { feed: "https://nope.example/rss" })).toEqual([]);
  });

  it("--starred ignores the today default", () => {
    const db = seedExportDb();
    setStarred(db, "u1", 1, true);
    const posts = getPostsForExport(db, "u1", { starred: true });
    expect(posts.map(p => p.title)).toEqual(["Old DF"]);
  });

  it("--unread excludes read posts", () => {
    const db = seedExportDb();
    setRead(db, "u1", 2, true);
    const posts = getPostsForExport(db, "u1", { unread: true });
    expect(posts.map(p => p.title)).toEqual(["Today Blog"]);
  });

  it("--post selects exactly one post regardless of date", () => {
    const db = seedExportDb();
    const posts = getPostsForExport(db, "u1", { post: 1 });
    expect(posts.map(p => p.title)).toEqual(["Old DF"]);
  });
});

describe("backfillContentMd", () => {
  it("fills content_md for rows that lack it and reports the count", () => {
    const db = openDatabase(":memory:");
    q.ensureUser(db, "u");
    const feedId = q.addFeed(db, "u", "https://e.example/feed", "E", "https://e.example");
    db.run("INSERT INTO feed_items (feed_id, guid, title, link, content, summary, pub_date, author, content_md) VALUES (?, 'g1', 'T', 'https://e/1', '<p>Hello <b>world</b></p>', '', '2026-01-01', '', NULL)", [feedId]);
    db.run("INSERT INTO feed_items (feed_id, guid, title, link, content, summary, pub_date, author, content_md) VALUES (?, 'g2', 'T2', 'https://e/2', '<p>already</p>', '', '2026-01-01', '', 'already')", [feedId]);
    expect(q.backfillContentMd(db, 100)).toBe(1);
    const row = db.query("SELECT content_md FROM feed_items WHERE guid = 'g1'").get() as { content_md: string };
    expect(row.content_md).toContain("Hello **world**");
    expect(q.backfillContentMd(db, 100)).toBe(0);
    closeDatabase(db);
  });
});

describe("pruneOldItems", () => {
  it("deletes old items that were marked read, keeps starred ones, and does not throw on their state rows", () => {
    const db = openDatabase(":memory:");
    q.ensureUser(db, "u");
    const feedId = q.addFeed(db, "u", "https://p.example/feed", "P", "https://p.example");
    const ins = (guid: string, pubDate: string) =>
      db.run("INSERT INTO feed_items (feed_id, guid, title, link, content, summary, pub_date, author, content_md) VALUES (?, ?, 'T', 'https://p/' || ?, '', '', ?, '', '')", [feedId, guid, guid, pubDate]);
    ins("old-read", "2020-01-01T00:00:00Z");
    ins("old-starred", "2020-01-02T00:00:00Z");
    ins("old-untouched", "2020-01-03T00:00:00Z");
    ins("fresh-read", new Date().toISOString());
    const id = (guid: string) => (db.query("SELECT id FROM feed_items WHERE guid = ?").get(guid) as { id: number }).id;
    q.setRead(db, "u", id("old-read"), true);
    q.setStarred(db, "u", id("old-starred"), true);
    q.setRead(db, "u", id("fresh-read"), true);

    expect(() => q.pruneOldItems(db, 90)).not.toThrow();

    const remaining = (db.query("SELECT guid FROM feed_items ORDER BY guid").all() as { guid: string }[]).map(r => r.guid);
    expect(remaining).toEqual(["fresh-read", "old-starred"]);
    const orphanState = db.query("SELECT COUNT(*) AS n FROM user_item_state WHERE item_id NOT IN (SELECT id FROM feed_items)").get() as { n: number };
    expect(orphanState.n).toBe(0);
    closeDatabase(db);
  });
});

describe("normalizeTitles", () => {
  it("rewrites stored titles that need cleaning and reports the count", () => {
    const db = openDatabase(":memory:");
    q.ensureUser(db, "u");
    const feedId = q.addFeed(db, "u", "https://k.example/feed", "K", "https://k.example");
    db.run("INSERT INTO feed_items (feed_id, guid, title, link, content, summary, pub_date, author, content_md) VALUES (?, 'd', '  New term:  &#8220;soft&#8221; ', 'https://k/1', '', '', '2026-08-01', '', '')", [feedId]);
    db.run("INSERT INTO feed_items (feed_id, guid, title, link, content, summary, pub_date, author, content_md) VALUES (?, 'c', 'Clean title', 'https://k/2', '', '', '2026-08-01', '', '')", [feedId]);
    expect(q.normalizeTitles(db)).toBe(1);
    const t = (db.query("SELECT title FROM feed_items WHERE guid = 'd'").get() as { title: string }).title;
    expect(t).toBe("New term: “soft”");
    expect(q.normalizeTitles(db)).toBe(0);
    closeDatabase(db);
  });
});

describe("user settings", () => {
  it("round-trips a per-user setting with a default when unset", () => {
    const db = openDatabase(":memory:");
    q.ensureUser(db, "u1"); q.ensureUser(db, "u2");
    expect(q.getUserSetting(db, "u1", "mouse")).toBeNull();
    q.setUserSetting(db, "u1", "mouse", "on");
    expect(q.getUserSetting(db, "u1", "mouse")).toBe("on");
    expect(q.getUserSetting(db, "u2", "mouse")).toBeNull();
    q.setUserSetting(db, "u1", "mouse", "off");
    expect(q.getUserSetting(db, "u1", "mouse")).toBe("off");
    closeDatabase(db);
  });
});

describe("paused subscriptions", () => {
  let db: Database;
  const today = new Date().toISOString();
  const item = (guid: string, title: string, pubDate: string, content = `<p>${title}</p>`) => ({ guid, title, link: `https://x/${guid}`, content, summary: "", pubDate, author: "" });
  beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
  afterEach(() => closeDatabase(db));

  it("hides paused feeds from lists, counts, search and export but lists them in subscriptions", () => {
    const a = q.addFeed(db, "u", "https://a.example/rss", "A", null);
    const b = q.addFeed(db, "u", "https://b.example/rss", "B", null);
    q.upsertFeedItems(db, a, [item("a1", "Alpha post", today)]); q.upsertFeedItems(db, b, [item("b1", "Beta post", today)]);
    db.run("UPDATE subscriptions SET paused = 1 WHERE user_id = 'u' AND feed_id = ?", [b]);
    expect(q.getUserPostList(db, "u", { filter: "all" }).map(p => p.title)).toEqual(["Alpha post"]);
    expect(q.getUserPosts(db, "u", { filter: "all" }).map(p => p.title)).toEqual(["Alpha post"]);
    expect(q.getPostsForExport(db, "u", { today: true }).map(p => p.title)).toEqual(["Alpha post"]);
    expect(q.searchPosts(db, "u", "post").map(p => p.title)).toEqual(["Alpha post"]);
    expect(q.searchTitles(db, "u", "POST").map(p => p.title)).toEqual(["Alpha post"]);
    const s = q.getUserStats(db, "u");
    expect(s.feedCount).toBe(2); expect(s.postCount).toBe(1); expect(s.unreadCount).toBe(1);
    expect(q.getUserSubscriptions(db, "u").map(r => [r.title, r.paused])).toEqual([["A", 0], ["B", 1]]);
  });
  it("searchTitles matches title substrings case-insensitively and ignores content", () => {
    const a = q.addFeed(db, "u", "https://a.example/rss", "A", null);
    q.upsertFeedItems(db, a, [item("a1", "Quiet title", today, "<p>loud body</p>"), item("a2", "Loud title", today)]);
    expect(q.searchTitles(db, "u", "loud").map(p => p.title)).toEqual(["Loud title"]);
  });
});

describe("search query safety", () => {
  let db: Database;
  const today = new Date().toISOString();
  beforeEach(() => {
    db = openDatabase(":memory:"); q.ensureUser(db, "u");
    const f = q.addFeed(db, "u", "https://a.example/rss", "A", null);
    q.upsertFeedItems(db, f, [{ guid: "a1", title: "What is a?b anyway", link: "https://x/1", content: "<p>rust async needle</p>", summary: "", pubDate: today, author: "" }] as any);
  });
  afterEach(() => closeDatabase(db));
  it("full-text search never throws on punctuation or FTS operators", () => {
    for (const bad of ["a?b", 'say "hi', "NEAR(", "rust*", "(", "-rust", "foo:bar", "a\"b"]) expect(() => q.searchPosts(db, "u", bad)).not.toThrow();
  });
  it("plain words still AND together", () => {
    expect(q.searchPosts(db, "u", "rust needle").length).toBe(1);
    expect(q.searchPosts(db, "u", "rust elephant").length).toBe(0);
    expect(q.searchPosts(db, "u", "a?b").length).toBe(1);   // punctuation inside a word is tolerated
  });
});

describe("opened_at", () => {
  let db: Database;
  beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); const f = q.addFeed(db, "u", "https://a.example/rss", "A", null); q.upsertFeedItems(db, f, [{ guid: "a1", title: "T", link: "https://x/1", content: "<p>x</p>", summary: "", pubDate: new Date().toISOString(), author: "" }] as any); });
  afterEach(() => closeDatabase(db));
  const openedAt = () => (db.query("SELECT opened_at FROM user_item_state WHERE user_id = 'u'").get() as any)?.opened_at ?? null;
  it("setRead stamps opened_at only when asked, only the first time, and never clears it", async () => {
    const id = (db.query("SELECT id FROM feed_items").get() as { id: number }).id;
    q.setRead(db, "u", id, true);                           // mark read without opening (m key / CLI)
    expect(openedAt()).toBeNull();
    q.setRead(db, "u", id, true, { opened: true });
    const first = openedAt(); expect(first).not.toBeNull();
    await new Promise(r => setTimeout(r, 1100));
    q.setRead(db, "u", id, false); q.setRead(db, "u", id, true, { opened: true });
    expect(openedAt()).toBe(first);
  });
  it("a first open on a row that does not exist yet also stamps it", () => {
    const id = (db.query("SELECT id FROM feed_items").get() as { id: number }).id;
    q.setRead(db, "u", id, true, { opened: true });
    expect(openedAt()).not.toBeNull();
  });
});

describe("getUnreadCountsByFeed", () => {
  it("counts unread items per subscribed feed", () => {
    const db = openDatabase(":memory:");
    q.ensureUser(db, "u");
    const a = q.addFeed(db, "u", "https://a.example/rss", "A", null);
    const b = q.addFeed(db, "u", "https://b.example/rss", "B", null);
    q.upsertFeedItems(db, a, [1, 2].map(i => ({ guid: `a${i}`, title: `A${i}`, link: `https://x/a${i}`, content: "", summary: "", pubDate: "2026-01-01T00:00:00Z", author: "", imageUrl: null })));
    q.upsertFeedItems(db, b, [{ guid: "b1", title: "B1", link: "https://x/b1", content: "", summary: "", pubDate: "2026-01-01T00:00:00Z", author: "", imageUrl: null }]);
    const b1 = (db.query("SELECT id FROM feed_items WHERE guid = 'b1'").get() as { id: number }).id;
    q.setRead(db, "u", b1, true);
    const counts = q.getUnreadCountsByFeed(db, "u");
    expect(counts.get(a)).toBe(2);
    expect(counts.get(b)).toBe(0);
    closeDatabase(db);
  });
});

describe("getUserSubscriptions order", () => {
  it("groups by category, then title, so `bubo list` prints each header once", () => {
    const db = openDatabase(":memory:");
    q.ensureUser(db, "u");
    const a = q.addFeed(db, "u", "https://a.example/rss", "Alpha", null); q.updateSubscriptionCategory(db, "u", a, "tech");
    q.addFeed(db, "u", "https://b.example/rss", "Beta", null);
    const c = q.addFeed(db, "u", "https://c.example/rss", "Gamma", null); q.updateSubscriptionCategory(db, "u", c, "tech");
    expect(q.getUserSubscriptions(db, "u").map(s => [s.category, s.title])).toEqual([["tech", "Alpha"], ["tech", "Gamma"], ["uncategorized", "Beta"]]);
    closeDatabase(db);
  });
});
