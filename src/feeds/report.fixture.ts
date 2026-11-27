// A week of fetch history for the report tests: one feed of each kind.
import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { recordFetchOutcome, startRun, finishRun } from "./outcome";
import type { FetchResult } from "./fetcher";

export const NOW = new Date("2026-11-23T13:00:00Z");   // a Monday
export const ago = (h: number) => new Date(NOW.getTime() - h * 3600_000);
export const fail = (error: string, status: number | null = null): FetchResult => ({ feed: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error, status, retryAfterSeconds: null });
export const ok = (): FetchResult => ({ feed: { title: "T", siteUrl: null, items: [] }, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: null, status: 200, retryAfterSeconds: null });

export function seedWeek(db: Database) {
  // disabled since Oct 20 (gone), two subscribers
  const dead = q.addFeed(db, "u", "https://dead.example/f", "Dead feed", null); q.addFeed(db, "v", "https://dead.example/f", "Dead feed", null);
  db.run("UPDATE feeds SET fetch_state='disabled', state_since='2026-10-20T00:00:00.000Z', last_error_kind='gone', last_error='HTTP 410', failing_since='2026-10-17T00:00:00.000Z' WHERE id = ?", [dead]);
  // stalled since 4 days ago (dns)
  const stalled = q.addFeed(db, "u", "https://gone.example/f", "Stalled feed", null);
  for (const h of [200, 160, 96]) recordFetchOutcome(db, stalled, fail("getaddrinfo ENOTFOUND gone.example"), "worker", ago(h));
  // live but flaky: two 503s this week, then fine
  const flaky = q.addFeed(db, "u", "https://flaky.example/f", "Flaky feed", null);
  recordFetchOutcome(db, flaky, fail("HTTP 503", 503), "worker", ago(50));
  recordFetchOutcome(db, flaky, fail("HTTP 502", 502), "worker", ago(49));
  recordFetchOutcome(db, flaky, ok(), "worker", ago(48));
  // rate-limited host with two feeds, three 429s this week, still backing off
  const s1 = q.addFeed(db, "u", "https://slow.example/a", "Slow A", null); q.addFeed(db, "u", "https://slow.example/b", "Slow B", null);
  for (const h of [30, 20, 1]) recordFetchOutcome(db, s1, fail("HTTP 429", 429), "worker", ago(h));
  // revived this week
  const back = q.addFeed(db, "u", "https://back.example/f", "Back feed", null);
  for (const h of [300, 250, 200]) recordFetchOutcome(db, back, fail("HTTP 500", 500), "worker", ago(h));
  recordFetchOutcome(db, back, ok(), "probe", ago(100));
  // runs: two finished, one that died
  const r1 = startRun(db, true, ago(100)); finishRun(db, r1, { attempted: 8, ok: 5, notModified: 1, failed: 2, newItems: 3, failedByKind: { dns: 1, server_error: 1 } }, ago(99.9));
  const r2 = startRun(db, true, ago(1)); finishRun(db, r2, { attempted: 8, ok: 6, notModified: 0, failed: 2, newItems: 1, failedByKind: { rate_limited: 1, dns: 1 } }, ago(0.9));
  startRun(db, true, ago(50));
  return { dead, stalled, flaky, s1, back };
}
