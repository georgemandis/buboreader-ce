// Bubo Reader CE's feed worker: fetch every subscribed feed that fetch health
// allows, record each outcome, then tidy up. Run it from cron (the Docker image
// does, every 30 minutes) or by hand: bun worker/fetch-feeds.ts --db data/bubo.db
import { parseArgs } from "util";
import { dirname, join } from "path";
import { openDatabase, closeDatabase } from "../src/db/database";
import { pruneOldItems, pruneOrphanedFeeds, backfillContentMd, normalizeTitles } from "../src/db/queries";
import { fetchableFeeds, toFetch } from "../src/feeds/schedule";
import { fetchAllFeeds } from "../src/feeds/fetcher";
import { recordFetchOutcome, startRun, finishRun, pruneHistory } from "../src/feeds/outcome";
import { writeFetchMetrics } from "../src/feeds/metrics-file";

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    db: { type: "string" },
    metrics: { type: "string" },
  },
});

const dbPath = values.db ?? "data/bubo.db";
const metricsPath = values.metrics ?? join(dirname(dbPath), "fetch-metrics.prom");
const db = openDatabase(dbPath);
const startedAt = new Date();

console.log(`[${startedAt.toISOString()}] Starting feed update...`);

// Fetch health: the run is on record from the start (a crash leaves a row
// without finished_at), stalled feeds due for their daily probe report as
// "probe", and every outcome goes through recordFetchOutcome, which owns
// the state machine and the 429 backoff.
const runId = startRun(db, false, startedAt);
const feeds = fetchableFeeds(db, startedAt).map(toFetch);
const stalledIds = new Set((db.query("SELECT id FROM feeds WHERE fetch_state = 'stalled'").all() as { id: number }[]).map(r => r.id));
console.log(`Fetching ${feeds.length} feeds...`);

const results = await fetchAllFeeds(feeds, 5);

const totals = { attempted: 0, ok: 0, notModified: 0, failed: 0, newItems: 0, failedByKind: {} as Record<string, number> };
let updated = 0;
const urlOf = new Map(feeds.map(f => [f.id, f.url]));

for (const [feedId, result] of results) {
  totals.attempted++;
  let outcome;
  try {
    outcome = recordFetchOutcome(db, feedId, result, stalledIds.has(feedId) ? "probe" : "worker", new Date(), runId);
  } catch (e) {
    // One feed's bookkeeping must not end the run for the others.
    totals.failed++;
    totals.failedByKind.other = (totals.failedByKind.other ?? 0) + 1;
    console.error(`  FAIL: ${urlOf.get(feedId)} - bookkeeping: ${e instanceof Error ? e.message : String(e)}`);
    continue;
  }
  if (result.error) {
    totals.failed++;
    const kind = outcome.kind ?? "other";
    totals.failedByKind[kind] = (totals.failedByKind[kind] ?? 0) + 1;
    console.error(`  FAIL: ${urlOf.get(feedId)} - ${kind}: ${result.error}${outcome.changed ? ` (${outcome.changed})` : ""}`);
    continue;
  }
  if (result.notModified) { totals.notModified++; continue; }
  totals.ok++;
  updated++;
  totals.newItems += outcome.newItems;
}

// Maintenance after the fetch. Each step is on its own: one that fails is
// logged and the rest still run, and the run bookkeeping below always happens
// (a maintenance failure once hid every run from the report and the metrics).
const step = (name: string, fn: () => void) => {
  try { fn(); } catch (e) { console.error(`${name}: ${e instanceof Error ? e.message : String(e)}`); }
};

// Backfill markdown for older rows so first view never pays for HTML→markdown
// synchronously in the TUI. Capped per run; later runs pick up the rest.
step("Backfill", () => {
  let backfilled = 0;
  for (let i = 0; i < 4; i++) {
    const n = backfillContentMd(db, 500);
    backfilled += n;
    if (n < 500) break;
  }
  if (backfilled > 0) console.log(`Backfilled content_md for ${backfilled} items`);
});

step("Normalize titles", () => {
  const retitled = normalizeTitles(db);
  if (retitled > 0) console.log(`Normalized ${retitled} item titles`);
});

console.log(`Updated ${updated} feeds, ${totals.newItems} new items, ${totals.failed} errors`);
step("Prune items", () => {
  const pruned = pruneOldItems(db);
  if (pruned > 0) console.log(`Pruned ${pruned} old items`);
});
step("Prune feeds", () => {
  const orphaned = pruneOrphanedFeeds(db);
  if (orphaned > 0) console.log(`Removed ${orphaned} orphaned feeds`);
});

// Close the run on record, trim old history, leave the metrics file, and
// print the one line fly logs carries. None of this may stop the worker.
const finishedAt = new Date();
try {
  finishRun(db, runId, totals, finishedAt);
  pruneHistory(db, finishedAt);
} catch (e) {
  console.error(`Fetch history: ${e instanceof Error ? e.message : String(e)}`);
}
try {
  writeFetchMetrics(db, metricsPath, finishedAt);
} catch (e) {
  console.error(`Metrics file: ${e instanceof Error ? e.message : String(e)}`);
}
const states = db.query("SELECT COALESCE(SUM(fetch_state = 'stalled'), 0) s, COALESCE(SUM(fetch_state = 'disabled'), 0) d FROM feeds").get() as { s: number; d: number };
const limited = (db.query("SELECT COUNT(DISTINCT host) c FROM feeds WHERE backoff_until > ? AND host <> ''").get(finishedAt.toISOString()) as { c: number }).c;
console.log(`fetch run: attempted=${totals.attempted} ok=${totals.ok} 304=${totals.notModified} failed=${totals.failed} stalled=${states.s} disabled=${states.d} rate_limited_hosts=${limited} new_items=${totals.newItems} seconds=${Math.round((finishedAt.getTime() - startedAt.getTime()) / 1000)}`);

closeDatabase(db);
