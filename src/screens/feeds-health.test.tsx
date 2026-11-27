// Fetch health on the Feeds screen: stalled/disabled markers with the
// reason, and `r` to retry a feed on the spot, with its three refusals.
import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import { opsFor } from "../db/ops";
import * as q from "../db/queries";
import { FeedsScreen, NUDGE_PER_HOUR } from "./feeds";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => {
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  q.addFeed(db, "u", "https://gm.example/feed", "George Mandis", "https://gm.example");
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const OLD = "2026-11-20T00:00:00.000Z";
const mark = (url: string, state: string, since: string, kind: string, lastFetched = OLD) =>
  db.run("UPDATE feeds SET fetch_state=?, state_since=?, last_error_kind=?, last_fetched=?, last_error='x' WHERE url=?", [state, since, kind, lastFetched, url]);
const okResult = (n = 1) => ({ feed: { title: "Daring Fireball", siteUrl: null, items: Array.from({ length: n }, (_, i) => ({ guid: `n${i}`, title: "new", link: `https://df.example/${i}`, content: "", summary: "", pubDate: "", author: "", imageUrl: null })) }, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: null, status: 200, retryAfterSeconds: null });
const failResult = (error = "HTTP 404", status = 404) => ({ feed: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error, status, retryAfterSeconds: null });
const state = (url: string) => (db.query("SELECT fetch_state s FROM feeds WHERE url = ?").get(url) as any).s;

describe("markers and status", () => {
  test("stalled and disabled feeds carry a marker and a status line with the reason and r", async () => {
    mark("https://df.example/feed", "stalled", "2026-11-19T00:00:00.000Z", "dns");
    mark("https://gm.example/feed", "disabled", "2026-10-20T00:00:00.000Z", "gone");
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} />, { columns: 120, rows: 30 });
    const f = s.lastFrame();
    expect(f).toContain("stalled"); expect(f).toContain("disabled"); expect(f).not.toContain("!");
    expect(f).toContain("Stalled since Nov 19 (DNS lookup failed). Probed daily. r retries now.");
    await s.type("j");
    expect(s.lastFrame()).toContain("Disabled since Oct 20 after a month of failures (HTTP 404 or gone). r retries now.");
    await s.unmount();
  });
  test("a live feed with a last error keeps the ! marker and no retry hint", async () => {
    db.run("UPDATE feeds SET last_error='HTTP 503', last_fetched=? WHERE url='https://df.example/feed'", [new Date(Date.now() - 14 * 60_000).toISOString()]);
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} />, { columns: 120, rows: 30 });
    expect(s.lastFrame()).toContain("!"); expect(s.lastFrame()).toContain("Last attempt failed 14m ago: HTTP 503"); expect(s.lastFrame()).not.toContain("r retry");
    await s.unmount();
  });
});

describe("r retries", () => {
  test("success revives and reports new items", async () => {
    mark("https://df.example/feed", "stalled", "2026-11-19T00:00:00.000Z", "dns");
    let calls = 0;
    const fetchers = { fetchFeed: async () => { calls++; return okResult(1) as any; }, discoverFeeds: async () => [] };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 120, rows: 30 });
    await s.type("r"); await sleep(80);
    expect(calls).toBe(1);
    expect(s.lastFrame()).toContain("Back. 1 new item.");
    expect(s.lastFrame()).not.toContain("stalled");
    expect(state("https://df.example/feed")).toBe("live");
    expect(opsFor(db).query("SELECT event, source FROM fetch_events").get()).toEqual({ event: "revived", source: "nudge" });
    await s.unmount();
  });
  test("a failing retry reports the reason and keeps the state", async () => {
    mark("https://gm.example/feed", "disabled", "2026-10-20T00:00:00.000Z", "gone");
    const fetchers = { fetchFeed: async () => failResult() as any, discoverFeeds: async () => [] };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 120, rows: 30 });
    await s.type("j"); await s.type("r"); await sleep(80);
    expect(s.lastFrame()).toContain("Still failing: HTTP 404");
    expect(state("https://gm.example/feed")).toBe("disabled");
    expect(opsFor(db).query("SELECT source, kind FROM fetch_failures").get()).toEqual({ source: "nudge", kind: "gone" });
    await s.unmount();
  });
  test("refused when tried under a minute ago, when the host is backing off, and after the hourly allowance", async () => {
    let calls = 0;
    const fetchers = { fetchFeed: async () => { calls++; return failResult("HTTP 500", 500) as any; }, discoverFeeds: async () => [] };
    mark("https://df.example/feed", "stalled", "2026-11-19T00:00:00.000Z", "dns", new Date().toISOString());
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 120, rows: 30 });
    await s.type("r"); await sleep(30);
    expect(s.lastFrame()).toContain("Tried less than a minute ago."); expect(calls).toBe(0);
    const until = new Date(Date.now() + 3600_000).toISOString();
    db.run("UPDATE feeds SET last_fetched = ?, backoff_until = ? WHERE url='https://df.example/feed'", [OLD, until]);
    await s.type("a"); await s.type("\x1b");   // re-read the list
    await s.type("r"); await sleep(30);
    expect(s.lastFrame()).toContain(`df.example asked us to wait until ${until.slice(11, 16)}.`); expect(calls).toBe(0);
    db.run("UPDATE feeds SET backoff_until = NULL WHERE url='https://df.example/feed'");
    // Each retry is asynchronous: wait for it to have happened and settled, not for a fixed time (a slow machine is not a failure).
    const waitFor = async (ok: () => boolean) => { for (const end = Date.now() + 3000; Date.now() < end && !ok();) await sleep(10); };
    for (let i = 0; i < NUDGE_PER_HOUR; i++) {
      db.run("UPDATE feeds SET last_fetched = ?, fetch_state = 'stalled' WHERE url='https://df.example/feed'", [OLD]);
      await s.type("a"); await s.type("\x1b");
      await s.type("r"); await waitFor(() => calls === i + 1); await sleep(40);
    }
    expect(calls).toBe(NUDGE_PER_HOUR);
    db.run("UPDATE feeds SET last_fetched = ? WHERE url='https://df.example/feed'", [OLD]);
    await s.type("a"); await s.type("\x1b");
    await s.type("r"); await waitFor(() => s.lastFrame().includes("That is enough retries for now."));
    expect(s.lastFrame()).toContain("That is enough retries for now."); expect(calls).toBe(NUDGE_PER_HOUR);
    await s.unmount();
  }, 20000);
  test("r on a live feed refreshes just that feed and says what came in", async () => {
    db.run("UPDATE feeds SET last_fetched = ?", [OLD]);
    const urls: string[] = [];
    const fetchers = { fetchFeed: async (u: string) => { urls.push(u); return okResult(2) as any; }, discoverFeeds: async () => [] };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 120, rows: 30 });
    await s.type("r"); await sleep(80);
    expect(urls).toEqual(["https://df.example/feed"]);
    expect(s.lastFrame()).toContain("Daring Fireball: 2 new items.");
    expect((db.query("SELECT last_success_at ls FROM feeds WHERE url='https://df.example/feed'").get() as any).ls).not.toBeNull();
    expect((db.query("SELECT last_fetched lf FROM feeds WHERE url='https://gm.example/feed'").get() as any).lf).toBe(OLD);
    await s.type("r"); await sleep(60);
    expect(s.lastFrame()).toContain("Fetched less than a minute ago."); expect(urls).toHaveLength(1);
    await s.unmount();
  });
  test("r on a live feed with nothing new, and one that fails", async () => {
    db.run("UPDATE feeds SET last_fetched = ?", [OLD]);
    let n = 0;
    const fetchers = { fetchFeed: async () => (n++ === 0 ? { ...okResult(0), notModified: true, feed: null, status: 304 } : failResult("HTTP 503", 503)) as any, discoverFeeds: async () => [] };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 120, rows: 30 });
    await s.type("r"); await sleep(80);
    expect(s.lastFrame()).toContain("Daring Fireball: nothing new.");
    await s.type("j"); await s.type("r"); await sleep(80);
    expect(s.lastFrame()).toContain("George Mandis: HTTP 503");
    await s.unmount();
  });
  test("a retry whose write fails reports Busy instead of throwing", async () => {   // Review Focus 3
    mark("https://df.example/feed", "stalled", "2026-11-19T00:00:00.000Z", "dns");
    const fetchers = { fetchFeed: async () => { db.run("PRAGMA query_only = 1"); return okResult() as any; }, discoverFeeds: async () => [] };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 120, rows: 30 });
    await s.type("r"); await sleep(80);
    expect(s.lastFrame()).toContain("Busy, try again in a moment.");
    db.run("PRAGMA query_only = 0");
    expect(state("https://df.example/feed")).toBe("stalled");
    await s.unmount();
  });
});

// A permanent redirect normally moves the feed to its new address. One that points at a URL with credentials is not followed there.
test("a redirect onto a URL with credentials is not adopted", async () => {
  const { recordFetchOutcome } = await import("../feeds/outcome");
  const id = (db.query("SELECT id FROM feeds WHERE url = 'https://df.example/feed'").get() as any).id;
  recordFetchOutcome(db, id, { ...okResult(), redirectedUrl: "https://alice:s3cret@df.example/private" } as any, "worker");
  expect((db.query("SELECT url FROM feeds WHERE id = ?").get(id) as any).url).toBe("https://df.example/feed");
  recordFetchOutcome(db, id, { ...okResult(), redirectedUrl: "https://df.example/moved" } as any, "worker");
  expect((db.query("SELECT url FROM feeds WHERE id = ?").get(id) as any).url).toBe("https://df.example/moved");
});
