// fetchReport reads feeds (bubo.db) and the history (ops.db) into one
// structure; renderReport prints it; reportHasNews decides whether the
// Monday email goes out.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import { opsFor } from "../db/ops";
import * as q from "../db/queries";
import { recordFetchOutcome, startRun, finishRun } from "./outcome";
import { fetchReport, renderReport, reportHasNews, reportSubject, normalizeMessage } from "./report";
import { NOW, ago, fail, ok, seedWeek } from "./report.fixture";

let db: Database;

beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); q.ensureUser(db, "v"); });
afterEach(() => closeDatabase(db));


test("an untitled feed goes by its address in the report, never with the address's credentials", () => {
  const { dead } = seedWeek(db);
  db.run("UPDATE feeds SET title = '', url = 'https://me:hunter2@dead.example/f' WHERE id = ?", [dead]);
  const r = fetchReport(db, NOW, 7);
  expect(r.disabled.map(f => f.title)).toEqual(["https://***@dead.example/f"]);
  expect(renderReport(r)).toContain("https://***@dead.example/f");
  expect(renderReport(r)).not.toContain("hunter2");
});

test("sections reflect state and the window; empty sections are omitted", () => {
  seedWeek(db);
  const r = fetchReport(db, NOW, 7);
  expect(r.disabled.map(f => [f.title, f.kind, f.subscribers])).toEqual([["Dead feed", "gone", 2]]);
  expect(r.disabled[0].since).toBe("2026-10-20T00:00:00.000Z");
  expect(r.stalled.map(f => f.title)).toEqual(["Stalled feed"]);
  expect(r.stalled[0].kind).toBe("dns"); expect(r.stalled[0].message).toContain("ENOTFOUND");
  expect(r.rateLimited).toEqual([{ host: "slow.example", attempts: 3, feeds: 2, backoffUntil: expect.any(String) }]);
  expect(r.blocked).toEqual([]);
  expect(r.flaky.map(f => [f.title, f.failures, f.kinds])).toEqual([["Flaky feed", 2, ["server_error"]]]);
  expect(r.changed.map(c => c.event)).toEqual(["revived", "stalled"]);   // the stall at ago(96) is in the window too, after the revival at ago(100)
  expect(r.changed.map(c => c.title)).toContain("Back feed");
  expect(r.runs).toMatchObject({ count: 3, unfinished: 1, attempted: 16, failed: 4 });
  expect(r.runs.longestSeconds).toBe(360);
  expect(r.topMessages[0]).toEqual({ message: "HTTP NNN", count: expect.any(Number) });
  expect(r.feeds).toBe(6); expect(r.subscriptions).toBe(7);
  const text = renderReport(r);
  expect(text).toContain("Disabled (1)"); expect(text).toContain("Stalled (1)"); expect(text).toContain("Rate-limited this week");
  expect(text).toContain("Changed this week"); expect(text).toContain("Flaky this week"); expect(text).toContain("Runs");
  expect(text).not.toContain("Blocked this week");
  expect(text).toContain("Dead feed"); expect(text).toContain("Oct 20"); expect(text).toContain("slow.example"); expect(text).toContain("1 did not finish");
  expect(text).not.toContain("No runs recorded");
  expect(reportHasNews(r)).toBe(true);
  expect(reportSubject(r)).toBe("Bubo fetch report: 1 disabled, 1 stalled, 1 rate-limited host, 1 run did not finish");   // seedWeek leaves one run unfinished
});

test("the stall event inside the window shows under Changed", () => {
  seedWeek(db);
  const r = fetchReport(db, NOW, 7);
  expect(r.changed.map(c => c.event).sort()).toEqual(["revived", "stalled"]);
});

test("blocked feeds that recovered still appear under Blocked this week", () => {
  const f = q.addFeed(db, "u", "https://wall.example/f", "Walled", null);
  recordFetchOutcome(db, f, fail("HTTP 403", 403), "worker", ago(120));
  recordFetchOutcome(db, f, ok(), "worker", ago(72));
  const r = fetchReport(db, NOW, 7);
  expect(r.blocked.map(b => b.title)).toEqual(["Walled"]);
  expect(r.stalled).toEqual([]);
  expect(reportHasNews(r)).toBe(true);
  expect(reportSubject(r)).toBe("Bubo fetch report: 1 blocked");
});

test("no runs in the window says so; flaky alone is not news", () => {   // Review Focus 4
  const f = q.addFeed(db, "u", "https://flaky.example/f", "Flaky", null);
  recordFetchOutcome(db, f, fail("HTTP 500", 500), "worker", ago(10));
  const r = fetchReport(db, NOW, 7);
  expect(r.runs.count).toBe(0);
  expect(renderReport(r)).toContain("No runs recorded in this window.");
  expect(r.flaky).toHaveLength(1);
  expect(reportHasNews(r)).toBe(false);
  expect(reportSubject(r)).toBe("Bubo fetch report: nothing to report");
});

test("top messages are normalized and counted; the window and --days show in the header", () => {
  const f = q.addFeed(db, "u", "https://x.example/f", "X", null);
  for (const m of ["HTTP 503", "HTTP 502", "HTTP 503", "getaddrinfo ENOTFOUND x.example"]) recordFetchOutcome(db, f, fail(m, m.startsWith("HTTP") ? parseInt(m.slice(5)) : null), "worker", ago(5));
  const r = fetchReport(db, NOW, 30);
  expect(r.topMessages).toEqual([{ message: "HTTP NNN", count: 3 }, { message: "getaddrinfo ENOTFOUND x.example", count: 1 }]);
  expect(renderReport(r)).toContain("last 30 days");
  expect(normalizeMessage("x".repeat(200) + " 12")).toHaveLength(80);
});

test("historyStart is the oldest run when ops.db is younger than the window", () => {
  const r1 = startRun(db, true, ago(48)); finishRun(db, r1, { attempted: 1, ok: 1, notModified: 0, failed: 0, newItems: 0, failedByKind: {} }, ago(47.9));
  const r = fetchReport(db, NOW, 7);
  expect(r.historyStart).toBe(ago(48).toISOString());
  expect(renderReport(r)).toContain("History starts Nov 21");
  const r3 = startRun(db, true, ago(24 * 10)); finishRun(db, r3, { attempted: 1, ok: 1, notModified: 0, failed: 0, newItems: 0, failedByKind: {} }, ago(24 * 10 - 0.1));
  expect(fetchReport(db, NOW, 7).historyStart).toBeNull();
});

test("no runs in the window, or a run that died, is news for the Monday email", async () => {   // review: a dead cron must not look like a quiet week
  expect(reportHasNews(fetchReport(db, NOW, 7))).toBe(false);   // nothing at all on record: a fresh install, not news
  const r0 = startRun(db, true, ago(24 * 20)); finishRun(db, r0, { attempted: 1, ok: 1, notModified: 0, failed: 0, newItems: 0, failedByKind: {} }, ago(24 * 20 - 0.1));
  const quiet = fetchReport(db, NOW, 7);
  expect(quiet.runs.count).toBe(0); expect(reportHasNews(quiet)).toBe(true);
  expect(reportSubject(quiet)).toBe("Bubo fetch report: no runs this week");
  startRun(db, true, ago(2));
  const died = fetchReport(db, NOW, 7);
  expect(reportHasNews(died)).toBe(true);
  expect(reportSubject(died)).toBe("Bubo fetch report: 1 run did not finish");
});
