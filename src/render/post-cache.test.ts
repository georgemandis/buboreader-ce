import { describe, it, expect, beforeEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase } from "../db/database";
import { getPostMarkdown, isPostCached, clearPostCache } from "./post-cache";

function seedDb(): { db: Database; itemId: number } {
  const db = openDatabase(":memory:");
  db.run("INSERT INTO users (id) VALUES ('u1')");
  db.run("INSERT INTO feeds (id, url, title) VALUES (1, 'https://f.com/rss', 'F')");
  db.run(`INSERT INTO feed_items (id, feed_id, guid, title, link, content, summary, pub_date)
          VALUES (42, 1, 'g1', 'Post', 'https://f.com/p', '<p>Hello <b>world</b></p>', '', '2026-07-01')`);
  return { db, itemId: 42 };
}

describe("post-cache", () => {
  beforeEach(() => clearPostCache());

  it("converts HTML to markdown", () => {
    const { db } = seedDb();
    const md = getPostMarkdown(db, 42);
    expect(md).toContain("Hello **world**");
  });

  it("returns the same string reference on repeat calls", () => {
    const { db } = seedDb();
    const first = getPostMarkdown(db, 42);
    const second = getPostMarkdown(db, 42);
    expect(second).toBe(first); // reference equality, not just value
    expect(isPostCached(42)).toBe(true);
  });

  it("does not re-read the DB once cached", () => {
    const { db } = seedDb();
    getPostMarkdown(db, 42);
    // Content is immutable in production (INSERT OR IGNORE); mutate here to prove the cache short-circuits
    db.run("UPDATE feed_items SET content = '<p>changed</p>' WHERE id = 42");
    expect(getPostMarkdown(db, 42)).toContain("Hello");
  });

  it("falls back to summary when content is empty", () => {
    const { db } = seedDb();
    db.run(`INSERT INTO feed_items (id, feed_id, guid, title, link, content, summary, pub_date)
            VALUES (43, 1, 'g2', 'P2', 'https://f.com/q', '', '<p>summary text</p>', '2026-07-01')`);
    expect(getPostMarkdown(db, 43)).toContain("summary text");
  });

  it("prefers content_md and backfills legacy rows", () => {
    const { db } = seedDb(); // seeded row has content_md NULL (raw INSERT)
    const md = getPostMarkdown(db, 42);
    expect(md).toContain("Hello **world**");
    const row = db.query("SELECT content_md as m FROM feed_items WHERE id = 42").get() as { m: string };
    expect(row.m).toContain("Hello **world**"); // backfilled

    clearPostCache();
    db.run("UPDATE feed_items SET content_md = 'from-column' WHERE id = 42");
    expect(getPostMarkdown(db, 42)).toBe("from-column"); // column wins over reconversion
  });
});
