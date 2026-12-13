// recordFetchOutcome: the one place every fetch path reports to. State
// machine (live → stalled → disabled → live), 429 host backoff, history.
import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import { opsFor } from "../db/ops";
import * as q from "../db/queries";
import { recordFetchOutcome, startRun, finishRun, pruneHistory, isFetchable } from "./outcome";
import type { FetchResult } from "./fetcher";

let db: Database; let feedId: number;
const T0 = new Date("2026-11-01T00:00:00Z");
const at = (h: number) => new Date(T0.getTime() + h * 3600_000);
const fail = (error: string, status: number | null = null, retryAfterSeconds: number | null = null): FetchResult =>
  ({ feed: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error, status, retryAfterSeconds });
const ok = (n = 1, redirectedUrl: string | null = null): FetchResult => ({
  feed: { title: "T", siteUrl: null, items: Array.from({ length: n }, (_, i) => ({ guid: `g${i}`, title: `i${i}`, link: `https://x/${i}`, content: "", summary: "", pubDate: "", author: "", imageUrl: null })) },
  etag: "e1", lastModified: null, redirectedUrl, notModified: false, error: null, status: 200, retryAfterSeconds: null,
});
const notModified = (): FetchResult => ({ feed: null, etag: "e1", lastModified: null, redirectedUrl: null, notModified: true, error: null, status: 304, retryAfterSeconds: null });
const feed = () => db.query("SELECT fetch_state s, failing_since fs, fail_count fc, last_error_kind k, backoff_until b, rate_limit_streak rs, next_probe_after p, last_success_at ls, host h, last_error le, state_since ss FROM feeds WHERE id = ?").get(feedId) as any;

beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); feedId = q.addFeed(db, "u", "https://a.example/feed", "A", null); });
afterEach(() => closeDatabase(db));

describe("stalling", () => {
  test("three failures over 72 hours stall the feed; two do not", () => {
    recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(0));
    recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(36));
    expect(feed().s).toBe("live"); expect(feed().le).toBe("HTTP 500");
    const o = recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(72));
    expect(o.changed).toBe("stalled"); expect(o.state).toBe("stalled"); expect(feed().s).toBe("stalled"); expect(feed().ss).toBe(at(72).toISOString());
    expect(feed().p).toBe(at(96).toISOString());
    expect(opsFor(db).query("SELECT event, kind, source FROM fetch_events").all()).toEqual([{ event: "stalled", kind: "server_error", source: "worker" }]);
  });
  test("many failures inside 72 hours do not stall", () => {
    for (let h = 0; h < 70; h += 1) recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(h));
    expect(feed().s).toBe("live"); expect(feed().fc).toBe(70);
  });
  test("gone and not_feed stall after 24 hours", () => {
    recordFetchOutcome(db, feedId, fail("HTTP 404", 404), "worker", at(0));
    recordFetchOutcome(db, feedId, fail("HTTP 404", 404), "worker", at(12));
    expect(feed().s).toBe("live");
    expect(recordFetchOutcome(db, feedId, fail("HTTP 404", 404), "worker", at(24)).state).toBe("stalled");
  });
  test("a success in the middle resets the streak; a 304 counts as success", () => {
    recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(0));
    recordFetchOutcome(db, feedId, ok(), "worker", at(1));
    expect(feed().fs).toBeNull(); expect(feed().fc).toBe(0); expect(feed().ls).toBe(at(1).toISOString()); expect(feed().le).toBeNull();
    recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(2));
    recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(40));
    expect(recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(73)).state).toBe("live");   // only 71 h since at(2)
    recordFetchOutcome(db, feedId, notModified(), "worker", at(74));
    expect(feed().fc).toBe(0); expect(feed().ls).toBe(at(74).toISOString());
  });
  test("a stalled probe that fails again pushes the next probe a day out and stays stalled", () => {
    for (const h of [0, 36, 72]) recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(h));
    const o = recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "probe", at(96));
    expect(o.changed).toBeNull(); expect(feed().s).toBe("stalled"); expect(feed().p).toBe(at(120).toISOString());
  });
});

describe("disabling and reviving", () => {
  const stall = () => { for (const h of [0, 36, 72]) recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(h)); };
  test("30 days stalled with failing probes disables; any success revives", () => {
    stall();
    for (let d = 4; d < 33; d++) recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "probe", at(d * 24));
    expect(feed().s).toBe("stalled");
    const o = recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "probe", at(33 * 24 + 1));
    expect(o.changed).toBe("disabled"); expect(feed().s).toBe("disabled"); expect(feed().p).toBeNull();
    const r = recordFetchOutcome(db, feedId, ok(2), "nudge", at(40 * 24));
    expect(r.changed).toBe("revived"); expect(r.newItems).toBe(2); expect(feed().s).toBe("live"); expect(feed().fs).toBeNull(); expect(feed().ss).toBe(at(40 * 24).toISOString());
    expect(opsFor(db).query("SELECT event FROM fetch_events ORDER BY id").all().map((e: any) => e.event)).toEqual(["stalled", "disabled", "revived"]);
    expect(db.query("SELECT COUNT(*) c FROM feed_items WHERE feed_id = ?").get(feedId)).toEqual({ c: 2 });
  });
  test("a disabled feed that fails a nudge stays disabled with no probe scheduled", () => {
    stall();
    db.run("UPDATE feeds SET fetch_state='disabled', next_probe_after=NULL WHERE id = ?", [feedId]);
    const o = recordFetchOutcome(db, feedId, fail("HTTP 404", 404), "nudge", at(1000));
    expect(o.state).toBe("disabled"); expect(o.changed).toBeNull(); expect(feed().p).toBeNull();
  });
  test("isFetchable: disabled never; stalled only when the probe is due; backoff blocks", () => {
    expect(isFetchable({ fetchState: "disabled", backoffUntil: null, nextProbeAfter: null }, at(0))).toBe(false);
    expect(isFetchable({ fetchState: "stalled", backoffUntil: null, nextProbeAfter: at(5).toISOString() }, at(4))).toBe(false);
    expect(isFetchable({ fetchState: "stalled", backoffUntil: null, nextProbeAfter: at(5).toISOString() }, at(5))).toBe(true);
    expect(isFetchable({ fetchState: "stalled", backoffUntil: null, nextProbeAfter: null }, at(0))).toBe(true);
    expect(isFetchable({ fetchState: "live", backoffUntil: at(1).toISOString(), nextProbeAfter: null }, at(0))).toBe(false);
    expect(isFetchable({ fetchState: "live", backoffUntil: at(1).toISOString(), nextProbeAfter: null }, at(1))).toBe(true);
    expect(isFetchable({ fetchState: "live", backoffUntil: null, nextProbeAfter: null }, at(0))).toBe(true);
  });
});

describe("429", () => {
  test("never advances the state, sets a doubling host-wide backoff capped at 24 h", () => {   // Review Focus 5
    const other = q.addFeed(db, "u", "https://a.example/other", "B", null);
    const elsewhere = q.addFeed(db, "u", "https://b.example/feed", "C", null);
    for (const h of [0, 36, 72, 108, 144]) recordFetchOutcome(db, feedId, fail("HTTP 429", 429), "worker", at(h));
    expect(feed().s).toBe("live"); expect(feed().fc).toBe(0); expect(feed().fs).toBeNull(); expect(feed().rs).toBe(5); expect(feed().k).toBe("rate_limited");
    expect(feed().b).toBe(new Date(at(144).getTime() + 16 * 3600_000).toISOString());   // 1h·2^4
    const o = db.query("SELECT backoff_until b, rate_limit_streak rs FROM feeds WHERE id = ?").get(other) as any;
    expect(o.b).toBe(feed().b); expect(o.rs).toBe(5);
    expect((db.query("SELECT backoff_until b FROM feeds WHERE id = ?").get(elsewhere) as any).b).toBeNull();
    const last = recordFetchOutcome(db, feedId, fail("HTTP 429", 429), "worker", at(200));
    expect(feed().b).toBe(new Date(at(200).getTime() + 24 * 3600_000).toISOString());   // capped
    expect(last.backoffUntil).toBe(feed().b);
    expect(opsFor(db).query("SELECT COUNT(*) c FROM fetch_failures WHERE kind = 'rate_limited'").get()).toEqual({ c: 6 });
  });
  test("Retry-After wins, capped at 24 h; a missing value falls back to the doubling rule", () => {   // Review Focus 1
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429, 300), "worker", at(0));
    expect(feed().b).toBe(new Date(at(0).getTime() + 300_000).toISOString());
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429, 10 * 86400), "worker", at(1));
    expect(feed().b).toBe(new Date(at(1).getTime() + 86400_000).toISOString());
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429, null), "worker", at(2));
    expect(feed().b).toBe(new Date(at(1).getTime() + 86400_000).toISOString());   // still inside the episode: the later time stands, streak stays 2
    expect(feed().rs).toBe(2);
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429, null), "worker", at(30));
    expect(feed().b).toBe(new Date(at(30).getTime() + 4 * 3600_000).toISOString());   // a new episode after the backoff: streak 3 → 4 h
  });
  test("a non-429 outcome clears the backoff and streak", () => {
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429), "worker", at(0));
    recordFetchOutcome(db, feedId, ok(), "worker", at(2));
    expect(feed().b).toBeNull(); expect(feed().rs).toBe(0);
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429), "worker", at(3));
    recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(5));
    expect(feed().b).toBeNull(); expect(feed().rs).toBe(0); expect(feed().fc).toBe(1);
  });
  test("a 429 while stalled does not count as a probe failure and does not touch the probe clock", () => {
    for (const h of [0, 36, 72]) recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(h));
    const before = feed().p;
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429), "probe", at(96));
    expect(feed().s).toBe("stalled"); expect(feed().p).toBe(before); expect(feed().fc).toBe(3);
  });
});

describe("history and bookkeeping", () => {
  test("a failure writes one fetch_failures row with host, kind, source and run id", () => {
    const run = startRun(db, true, at(0));
    recordFetchOutcome(db, feedId, fail("getaddrinfo ENOTFOUND a.example"), "worker", at(0), run);
    expect(opsFor(db).query("SELECT feed_id, host, kind, source, run_id, at FROM fetch_failures").get()).toEqual({ feed_id: feedId, host: "a.example", kind: "dns", source: "worker", run_id: run, at: at(0).toISOString() });
    expect(feed().k).toBe("dns"); expect(feed().h).toBe("a.example");
  });
  test("success through a redirect moves the host and stays live", () => {   // Review Focus 2
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429), "worker", at(0));
    recordFetchOutcome(db, feedId, ok(1, "https://new.example/feed"), "worker", at(3));
    expect(feed().h).toBe("new.example"); expect(feed().s).toBe("live"); expect(feed().b).toBeNull();
    expect((db.query("SELECT url, etag FROM feeds WHERE id = ?").get(feedId) as any)).toEqual({ url: "https://new.example/feed", etag: "e1" });
  });
  test("finishRun fills totals and current state counts; pruneHistory drops old rows", () => {
    for (const h of [0, 36, 72]) recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(h));
    const run = startRun(db, false, at(0));
    finishRun(db, run, { attempted: 3, ok: 1, notModified: 1, failed: 1, newItems: 4, failedByKind: { dns: 1 } }, at(0.1));
    const r = opsFor(db).query("SELECT * FROM fetch_runs WHERE id = ?").get(run) as any;
    expect(r.finished_at).toBe(at(0.1).toISOString()); expect(JSON.parse(r.failed_by_kind)).toEqual({ dns: 1 });
    expect(r.attempted).toBe(3); expect(r.new_items).toBe(4); expect(r.stalled_now).toBe(1); expect(r.disabled_now).toBe(0); expect(r.hosted).toBe(0);
    opsFor(db).run("INSERT INTO fetch_failures (feed_id, host, at, kind, message, source) VALUES (1,'h','2020-01-01T00:00:00.000Z','dns','x','worker')");
    opsFor(db).run("INSERT INTO fetch_runs (started_at, hosted) VALUES ('2020-01-01T00:00:00.000Z', 0)");
    opsFor(db).run("INSERT INTO fetch_events (feed_id, at, event, source) VALUES (1,'2020-01-01T00:00:00.000Z','stalled','worker')");
    expect(pruneHistory(db, at(0))).toEqual({ runs: 1, failures: 1, events: 1 });
    expect(opsFor(db).query("SELECT COUNT(*) c FROM fetch_failures").get()).toEqual({ c: 3 });   // the three recent ones stay
  });
  test("message is truncated to 300 characters", () => {
    recordFetchOutcome(db, feedId, fail("x".repeat(1000)), "worker", at(0));
    expect(((opsFor(db).query("SELECT message m FROM fetch_failures").get() as any).m as string).length).toBe(300);
  });
  test("an unknown feed id is a no-op that returns ok=false", () => {
    const o = recordFetchOutcome(db, 9999, fail("HTTP 500", 500), "worker", at(0));
    expect(o.ok).toBe(false); expect(o.state).toBe("live");
    expect(opsFor(db).query("SELECT COUNT(*) c FROM fetch_failures").get()).toEqual({ c: 0 });
  });
});

describe("review fixes", () => {
  test("429s from siblings in the same run share one backoff episode instead of doubling each other", () => {   // review 2
    const ids = [feedId, ...Array.from({ length: 7 }, (_, i) => q.addFeed(db, "u", `https://a.example/f${i}`, `F${i}`, null))];
    for (const id of ids) recordFetchOutcome(db, id, fail("HTTP 429", 429), "worker", at(0));
    const rows = db.query("SELECT backoff_until b, rate_limit_streak rs FROM feeds WHERE host = 'a.example'").all() as any[];
    expect(rows).toHaveLength(8);
    for (const r of rows) { expect(r.rs).toBe(1); expect(r.b).toBe(at(1).toISOString()); }
    // a later run, after the backoff passed, is a new episode and doubles
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429), "worker", at(2));
    expect(feed().rs).toBe(2); expect(feed().b).toBe(at(4).toISOString());
  });
  test("Retry-After of zero or less falls back to the doubling rule", () => {   // review 3
    recordFetchOutcome(db, feedId, fail("HTTP 429", 429, 0), "worker", at(0));
    expect(feed().b).toBe(at(1).toISOString());
  });
  test("a redirect onto a URL another feed already has keeps this row's URL and still succeeds", () => {   // review 4
    const other = q.addFeed(db, "u", "https://a.example/canonical", "Canon", null);
    const o = recordFetchOutcome(db, feedId, ok(1, "https://a.example/canonical"), "worker", at(0));
    expect(o.ok).toBe(true);
    expect((db.query("SELECT url FROM feeds WHERE id = ?").get(feedId) as any).url).toBe("https://a.example/feed");
    expect((db.query("SELECT url FROM feeds WHERE id = ?").get(other) as any).url).toBe("https://a.example/canonical");
    expect(feed().ls).toBe(at(0).toISOString());
  });
  test("ops.db trouble never stops the feed's own bookkeeping", () => {   // review 5
    opsFor(db).run("PRAGMA query_only = 1");
    const o = recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(0));
    expect(o.ok).toBe(false); expect(feed().fc).toBe(1); expect(feed().le).toBe("HTTP 500");
    for (const h of [36, 72]) recordFetchOutcome(db, feedId, fail("HTTP 500", 500), "worker", at(h));
    expect(feed().s).toBe("stalled");
    const r = recordFetchOutcome(db, feedId, ok(), "worker", at(80));
    expect(r.changed).toBe("revived"); expect(feed().s).toBe("live");
    expect(startRun(db, true, at(0))).toBeNull();
    expect(() => finishRun(db, null, { attempted: 0, ok: 0, notModified: 0, failed: 0, newItems: 0, failedByKind: {} }, at(0))).not.toThrow();
    opsFor(db).run("PRAGMA query_only = 0");
  });
});

describe("posts past the keep window", () => {
  // A feed that still lists posts older than pruneOldItems keeps must not bring them back each run, only for the prune to delete them again.
  const dated = (...pubDates: string[]): FetchResult => ({ ...ok(0), feed: { title: "T", siteUrl: null, items: pubDates.map((pubDate, i) => ({ guid: `d${i}`, title: `d${i}`, link: `https://x/d${i}`, content: "", summary: "", pubDate, author: "", imageUrl: null })) } });
  test("a fetch skips posts older than the keep window and keeps the rest, undated ones included", () => {
    const o = recordFetchOutcome(db, feedId, dated("2026-07-01T00:00:00Z", "2026-10-30T00:00:00Z", ""), "worker", at(0));
    expect(o.newItems).toBe(2);
    expect((db.query("SELECT guid FROM feed_items ORDER BY guid").all() as { guid: string }[]).map(r => r.guid)).toEqual(["d1", "d2"]);
  });
  test("what the prune removed does not come back on the next fetch", () => {
    const now = new Date();
    const old = new Date(now.getTime() - 100 * 86400_000).toISOString();
    const fresh = new Date(now.getTime() - 86400_000).toISOString();
    q.upsertFeedItems(db, feedId, dated(old, fresh).feed!.items);   // as before the fix: the old post got in
    expect(q.pruneOldItems(db)).toBe(1);
    expect(recordFetchOutcome(db, feedId, dated(old, fresh), "worker", now).newItems).toBe(0);
    expect(q.pruneOldItems(db)).toBe(0);
  });
});
