// The worker leaves a Prometheus text file the Go server appends to /metrics.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, readFileSync, existsSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { startRun, finishRun } from "./outcome";
import { writeFetchMetrics } from "./metrics-file";

let db: Database; let dir: string;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); dir = mkdtempSync(join(tmpdir(), "metrics-")); });
afterEach(() => closeDatabase(db));
const NOW = new Date("2026-11-22T12:00:00Z");

test("no finished run: only the state gauges and totals, no last-run timestamp", () => {   // Review Focus 4
  const path = join(dir, "fetch-metrics.prom");
  writeFetchMetrics(db, path, NOW);
  const text = readFileSync(path, "utf8");
  expect(text).toContain("bubo_fetch_feeds_stalled 0");
  expect(text).toContain("bubo_fetch_feeds_disabled 0");
  expect(text).toContain("bubo_fetch_hosts_rate_limited 0");
  expect(text).toContain("bubo_fetch_runs_total 0");
  expect(text).toContain("bubo_fetch_failures_total 0");
  expect(text).not.toContain("bubo_fetch_last_run_timestamp_seconds");
  expect(text).not.toContain("bubo_fetch_run_attempted");
  expect(text.endsWith("\n")).toBe(true);
  expect(text).toContain("# TYPE bubo_fetch_feeds_stalled gauge");
});

test("after a run: last-run gauges, per-kind lines, stalled/disabled counts, rate-limited hosts", () => {
  const a = q.addFeed(db, "u", "https://slow.example/a", "A", null);
  const b = q.addFeed(db, "u", "https://slow.example/b", "B", null);
  const d = q.addFeed(db, "u", "https://dead.example/f", "D", null);
  const s = q.addFeed(db, "u", "https://stall.example/f", "S", null);
  const future = new Date(NOW.getTime() + 3600_000).toISOString();
  db.run("UPDATE feeds SET backoff_until = ? WHERE id IN (?, ?)", [future, a, b]);
  db.run("UPDATE feeds SET fetch_state = 'disabled' WHERE id = ?", [d]);
  db.run("UPDATE feeds SET fetch_state = 'stalled' WHERE id = ?", [s]);
  const run = startRun(db, true, new Date(NOW.getTime() - 60_000));
  const finishedAt = new Date(NOW.getTime() - 30_000);
  finishRun(db, run, { attempted: 10, ok: 6, notModified: 1, failed: 3, newItems: 12, failedByKind: { dns: 2, rate_limited: 1 } }, finishedAt);
  const path = join(dir, "fetch-metrics.prom");
  writeFetchMetrics(db, path, NOW);
  const text = readFileSync(path, "utf8");
  expect(text).toContain(`bubo_fetch_last_run_timestamp_seconds ${Math.floor(finishedAt.getTime() / 1000)}`);
  expect(text).toContain("bubo_fetch_run_attempted 10");
  expect(text).toContain("bubo_fetch_run_failed 3");
  expect(text).toContain('bubo_fetch_run_failed_by_kind{kind="dns"} 2');
  expect(text).toContain('bubo_fetch_run_failed_by_kind{kind="rate_limited"} 1');
  expect(text).toContain("bubo_fetch_hosts_rate_limited 1");
  expect(text).toContain("bubo_fetch_feeds_disabled 1");
  expect(text).toContain("bubo_fetch_feeds_stalled 1");
  expect(text).toContain("bubo_fetch_runs_total 1");
  expect(text).toContain("bubo_fetch_failures_total 3");
});

test("writes atomically: a bad directory throws and leaves nothing behind", () => {
  expect(() => writeFetchMetrics(db, join(dir, "nope", "x.prom"), NOW)).toThrow();
  expect(existsSync(join(dir, "nope"))).toBe(false);
});
