import { hasCredentials } from "./authenticated";
import { Database } from "bun:sqlite";
import type { FetchResult } from "./fetcher";
import { classifyFailure, hostOf, type FailureKind } from "./failure-kind";
import { opsFor } from "../db/ops";
import { upsertFeedItems, updateFeedMeta, withBusyRetry, withinKeep } from "../db/queries";
import type { SERVICE } from "../edition/identity";

// ops.db is history: a write that fails is logged and skipped, never allowed
// to stop a feed's own bookkeeping in bubo.db.
function opsWrite<T>(what: string, fn: () => T): T | null {
  try { return fn(); } catch (err) { process.stderr.write(`ops.db ${what}: ${err instanceof Error ? err.message : String(err)}\n`); return null; }
}

// Every path that fetches a feed (worker, daily probe, reader's nudge,
// add-feed, Settings "update now", the CLI, admin) reports here. This is the
// only code that moves a feed between live, stalled and disabled, applies
// the 429 host backoff, and writes the history rows in ops.db.

export type FetchSource = "worker" | "probe" | "nudge" | "add" | "update" | "cli" | typeof SERVICE.operatorSource;
export type FetchState = "live" | "stalled" | "disabled";

export interface Outcome {
  ok: boolean;
  kind: FailureKind | null;
  state: FetchState;
  changed: "stalled" | "disabled" | "revived" | null;
  newItems: number;
  backoffUntil: string | null;
}

export const STALL_HOURS = 72;
export const STALL_MIN_ATTEMPTS = 3;
export const STALL_HOURS_EXPLICIT = 24;        // gone, not_feed: the server said so
export const DISABLE_DAYS = 30;
export const PROBE_HOURS = 24;
export const BACKOFF_BASE_MINUTES = 60;
export const BACKOFF_CAP_MINUTES = 1440;
export const FAILURE_MESSAGE_MAX = 300;
export const FAILURES_RETENTION_DAYS = 90;
export const RUNS_RETENTION_DAYS = 400;

const H = 3600_000, D = 24 * H;
const iso = (d: Date) => d.toISOString();
const plus = (d: Date, ms: number) => iso(new Date(d.getTime() + ms));
const EXPLICIT: FailureKind[] = ["gone", "not_feed"];

/** The one scheduling rule: not disabled, not backing off, and a stalled feed only when its probe is due. */
export function isFetchable(row: { fetchState: string; backoffUntil: string | null; nextProbeAfter: string | null }, now: Date): boolean {
  if (row.fetchState === "disabled") return false;
  const t = iso(now);
  if (row.backoffUntil && row.backoffUntil > t) return false;
  if (row.fetchState === "stalled" && row.nextProbeAfter && row.nextProbeAfter > t) return false;
  return true;
}

interface FeedRow { id: number; url: string; fetch_state: FetchState; state_since: string | null; failing_since: string | null; fail_count: number; rate_limit_streak: number; backoff_until: string | null; host: string | null }

export function recordFetchOutcome(db: Database, feedId: number, result: FetchResult, source: FetchSource, now: Date = new Date(), runId: number | null = null): Outcome {
  // One IMMEDIATE transaction around the read and the writes: the row is
  // read under the write lock, so the decision is made on current state and a
  // concurrent worker, TUI or CLI cannot leave this with a stale snapshot
  // (SQLITE_BUSY_SNAPSHOT). ops.db writes are collected and done after, best-effort.
  const after: (() => void)[] = [];
  const outcome = withBusyRetry(() => { after.length = 0; return db.transaction(() => recordInTransaction(db, feedId, result, source, now, runId, after)).immediate(); });
  for (const fn of after) fn();
  return outcome;
}

function recordInTransaction(db: Database, feedId: number, result: FetchResult, source: FetchSource, now: Date, runId: number | null, after: (() => void)[]): Outcome {
  const row = db.query("SELECT id, url, fetch_state, state_since, failing_since, fail_count, rate_limit_streak, backoff_until, host FROM feeds WHERE id = ?").get(feedId) as FeedRow | null;
  if (!row) return { ok: false, kind: null, state: "live", changed: null, newItems: 0, backoffUntil: null };
  const t = iso(now);
  const ops = opsFor(db);
  let host = hostOf(result.redirectedUrl ?? row.url);

  if (!result.error) {
    // Success or 304: items, meta, streak cleared, back to live.
    let newItems = 0;
    let changed: Outcome["changed"] = null;
    // A redirect onto a URL another feed already has (http → https, say) keeps this row's URL: feeds.url is unique.
    const taken = result.redirectedUrl ? db.query("SELECT 1 FROM feeds WHERE url = ? AND id <> ?").get(result.redirectedUrl, feedId) : null;
    // Nor is a redirect followed onto a URL that carries credentials: nothing stores those (feeds/authenticated.ts).
    const newUrl = result.redirectedUrl && !taken && !hasCredentials(result.redirectedUrl) ? result.redirectedUrl : undefined;
    if (!newUrl) host = hostOf(row.url);
    if (result.feed) newItems = upsertFeedItems(db, feedId, withinKeep(result.feed.items, now));
    updateFeedMeta(db, feedId, { lastFetched: t, lastError: null, etag: result.etag, lastModified: result.lastModified, url: newUrl });
    const revive = row.fetch_state !== "live";
    db.run(`UPDATE feeds SET last_success_at = ?, failing_since = NULL, fail_count = 0, last_error_kind = NULL, backoff_until = NULL,
              rate_limit_streak = 0, next_probe_after = NULL, host = ?, fetch_state = 'live', state_since = CASE WHEN fetch_state = 'live' THEN state_since ELSE ? END
            WHERE id = ?`, [t, host, t, feedId]);
    if (revive) changed = "revived";
    if (changed) after.push(() => opsWrite("event", () => ops.run("INSERT INTO fetch_events (feed_id, at, event, kind, message, source) VALUES (?, ?, 'revived', NULL, NULL, ?)", [feedId, t, source])));
    return { ok: true, kind: null, state: "live", changed, newItems, backoffUntil: null };
  }

  const kind = classifyFailure(result) ?? "other";
  const message = result.error.slice(0, FAILURE_MESSAGE_MAX);
  const recordFailure = () => after.push(() => opsWrite("failure", () => ops.run("INSERT INTO fetch_failures (feed_id, host, at, kind, message, source, run_id) VALUES (?, ?, ?, ?, ?, ?, ?)", [feedId, host, t, kind, message, source, runId])));

  if (kind === "rate_limited") {
    // "Us", not "dead": back the whole host off; never touch the streak or state.
    // Siblings answered 429 in the same run share one episode: while the host's
    // backoff is still in the future the streak stays and the later time wins.
    const sameEpisode = !!row.backoff_until && row.backoff_until > t;
    const streak = sameEpisode ? Math.max(1, row.rate_limit_streak) : row.rate_limit_streak + 1;
    const cap = BACKOFF_CAP_MINUTES * 60_000;
    const wait = result.retryAfterSeconds != null && result.retryAfterSeconds > 0
      ? Math.min(result.retryAfterSeconds * 1000, cap)
      : Math.min(BACKOFF_BASE_MINUTES * 60_000 * 2 ** (streak - 1), cap);
    let until = plus(now, wait);
    if (sameEpisode && row.backoff_until! > until) until = row.backoff_until!;
    db.run("UPDATE feeds SET last_fetched = ?, last_error = ?, last_error_kind = ?, host = ? WHERE id = ?", [t, result.error, kind, host, feedId]);
    db.run("UPDATE feeds SET backoff_until = ?, rate_limit_streak = ? WHERE host = ? AND host <> ''", [until, streak, host]);
    if (!host) db.run("UPDATE feeds SET backoff_until = ?, rate_limit_streak = ? WHERE id = ?", [until, streak, feedId]);
    recordFailure();
    return { ok: false, kind, state: row.fetch_state, changed: null, newItems: 0, backoffUntil: until };
  }

  // An ordinary failure: extend the streak, then see whether it crosses a line.
  const failingSince = row.failing_since ?? t;
  const failCount = row.fail_count + 1;
  const hoursFailing = (now.getTime() - Date.parse(failingSince)) / H;
  let state: FetchState = row.fetch_state;
  let changed: Outcome["changed"] = null;
  let nextProbe: string | null = null;
  if (state === "live") {
    const window = EXPLICIT.includes(kind) ? STALL_HOURS_EXPLICIT : STALL_HOURS;
    if (failCount >= STALL_MIN_ATTEMPTS && hoursFailing >= window) { state = "stalled"; changed = "stalled"; nextProbe = plus(now, PROBE_HOURS * H); }
  } else if (state === "stalled") {
    const daysStalled = (now.getTime() - Date.parse(row.state_since ?? t)) / D;
    if (daysStalled >= DISABLE_DAYS) { state = "disabled"; changed = "disabled"; nextProbe = null; }
    else nextProbe = plus(now, PROBE_HOURS * H);
  }
  db.run(`UPDATE feeds SET last_fetched = ?, last_error = ?, last_error_kind = ?, host = ?, failing_since = ?, fail_count = ?,
            backoff_until = NULL, rate_limit_streak = 0, fetch_state = ?, state_since = CASE WHEN fetch_state = ? THEN state_since ELSE ? END, next_probe_after = ?
          WHERE id = ?`, [t, result.error, kind, host, failingSince, failCount, state, state, t, nextProbe, feedId]);
  recordFailure();
  if (changed) after.push(() => opsWrite("event", () => ops.run("INSERT INTO fetch_events (feed_id, at, event, kind, message, source) VALUES (?, ?, ?, ?, ?, ?)", [feedId, t, changed, kind, message, source])));
  return { ok: false, kind, state, changed, newItems: 0, backoffUntil: null };
}

/** Opens a run row; null when ops.db cannot take it (the run still happens, unrecorded). */
/** `service`: the run applied a refresh cadence across many readers (recorded in the history as `hosted`). */
export function startRun(db: Database, service: boolean, now: Date = new Date()): number | null {
  return opsWrite("run start", () => {
    const r = opsFor(db).query("INSERT INTO fetch_runs (started_at, hosted) VALUES (?, ?) RETURNING id").get(iso(now), service ? 1 : 0) as { id: number };
    return r.id;
  });
}

export function finishRun(db: Database, runId: number | null, totals: { attempted: number; ok: number; notModified: number; failed: number; newItems: number; failedByKind: Record<string, number> }, now: Date = new Date()): void {
  if (runId == null) return;
  const counts = db.query("SELECT SUM(fetch_state = 'stalled') s, SUM(fetch_state = 'disabled') d FROM feeds").get() as { s: number | null; d: number | null };
  opsWrite("run finish", () => opsFor(db).run(`UPDATE fetch_runs SET finished_at = ?, attempted = ?, ok = ?, not_modified = ?, failed = ?, new_items = ?, stalled_now = ?, disabled_now = ?, failed_by_kind = ? WHERE id = ?`,
    [iso(now), totals.attempted, totals.ok, totals.notModified, totals.failed, totals.newItems, counts.s ?? 0, counts.d ?? 0, JSON.stringify(totals.failedByKind), runId]));
}

export function pruneHistory(db: Database, now: Date = new Date()): { runs: number; failures: number; events: number } {
  const ops = opsFor(db);
  const failures = ops.run("DELETE FROM fetch_failures WHERE at < ?", [plus(now, -FAILURES_RETENTION_DAYS * D)]).changes;
  const runs = ops.run("DELETE FROM fetch_runs WHERE started_at < ?", [plus(now, -RUNS_RETENTION_DAYS * D)]).changes;
  const events = ops.run("DELETE FROM fetch_events WHERE at < ?", [plus(now, -RUNS_RETENTION_DAYS * D)]).changes;
  return { runs, failures, events };
}
