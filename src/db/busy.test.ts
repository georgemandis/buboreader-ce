// Two writers on one WAL database: a transaction that begins by reading and
// then writes fails with SQLITE_BUSY_SNAPSHOT the moment another connection
// commits in between, and busy_timeout cannot save it. Seen live on
// 2026-11-22: Settings → Update feeds now died inside upsertFeedItems while
// the worker was running. Write paths must take the write lock first.
import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { openDatabase, closeDatabase } from "./database";
import * as q from "./queries";
import { recordFetchOutcome } from "../feeds/outcome";

const item = (guid: string) => ({ guid, title: guid, link: `https://x/${guid}`, content: "<p>hi</p>", summary: "", pubDate: new Date().toISOString(), author: "", imageUrl: null });

test("the mechanism: a deferred transaction that reads, loses to another writer, then writes, gets BUSY_SNAPSHOT", () => {
  const dir = mkdtempSync(join(tmpdir(), "busy-"));
  const path = join(dir, "bubo.db");
  const a = openDatabase(path); q.ensureUser(a, "u");
  const b = new Database(path); b.run("PRAGMA busy_timeout=200");
  a.run("PRAGMA busy_timeout=200");
  let code = "";
  try {
    a.transaction(() => {
      a.query("SELECT COUNT(*) c FROM feeds").get();                       // read: the snapshot starts here
      b.run("INSERT INTO feeds (url, title, host) VALUES ('https://b/f', 'B', 'b')");   // another writer commits
      a.run("INSERT INTO feeds (url, title, host) VALUES ('https://a/f', 'A', 'a')");   // upgrade to write: stale snapshot
    })();
  } catch (e: any) { code = e.code; }
  expect(code).toBe("SQLITE_BUSY_SNAPSHOT");
  b.close(); closeDatabase(a);
});

test("upsertFeedItems and recordFetchOutcome survive a concurrent writer hammering the database", async () => {
  const dir = mkdtempSync(join(tmpdir(), "busy-"));
  const path = join(dir, "bubo.db");
  const db = openDatabase(path); q.ensureUser(db, "u");
  const feedId = q.addFeed(db, "u", "https://a.example/feed", "A", null);
  const other = q.addFeed(db, "u", "https://b.example/feed", "B", null);
  // A second process writes to feeds as fast as it can for a few seconds.
  const writer = Bun.spawn(["bun", "-e", `
    const { Database } = require("bun:sqlite");
    const db = new Database(${JSON.stringify(path)}); db.run("PRAGMA busy_timeout=5000");
    const end = Date.now() + 4000; let n = 0;
    while (Date.now() < end) { db.run("UPDATE feeds SET title = ? WHERE id = ?", ["B" + (n++), ${other}]); }
    console.log(n);
  `], { stdout: "pipe", stderr: "pipe" });
  await new Promise(r => setTimeout(r, 300));
  const errors: string[] = [];
  for (let i = 0; i < 400; i++) {
    try {
      q.upsertFeedItems(db, feedId, [item(`g${i}`), item(`g${i}-b`)]);
      recordFetchOutcome(db, feedId, { feed: { title: "A", siteUrl: null, items: [item(`h${i}`)] }, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: null, status: 200, retryAfterSeconds: null }, "update");
    } catch (e: any) { errors.push(e.code ?? String(e)); }
  }
  const [out] = await Promise.all([new Response(writer.stdout).text(), writer.exited]);
  expect(parseInt(out, 10)).toBeGreaterThan(100);   // the writer really was writing
  expect(errors).toEqual([]);
  expect(db.query("SELECT COUNT(*) c FROM feed_items WHERE feed_id = ?").get(feedId)).toEqual({ c: 1200 });
  closeDatabase(db);
}, 30_000);
