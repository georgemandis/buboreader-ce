import { Database } from "bun:sqlite";
import { writeFileSync, renameSync } from "fs";
import { opsFor } from "../db/ops";

// Prometheus text the worker leaves at <data dir>/fetch-metrics.prom after
// each run. The Go server appends the file to /metrics verbatim, so Fly's
// Grafana sees fetch health next to sessions. Written to a temp file and
// renamed, so a reader never sees half a file.

export function renderFetchMetrics(db: Database, now: Date = new Date()): string {
  const ops = opsFor(db);
  const out: string[] = [];
  const gauge = (name: string, help: string, value: number | string, labels = "") => {
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} gauge`, `${name}${labels} ${value}`);
  };
  const counter = (name: string, help: string, value: number) => {
    out.push(`# HELP ${name} ${help}`, `# TYPE ${name} counter`, `${name} ${value}`);
  };

  const last = ops.query("SELECT finished_at, attempted, failed, failed_by_kind FROM fetch_runs WHERE finished_at IS NOT NULL ORDER BY finished_at DESC LIMIT 1").get() as { finished_at: string; attempted: number; failed: number; failed_by_kind: string } | null;
  if (last) {
    gauge("bubo_fetch_last_run_timestamp_seconds", "When the last finished feed fetch run ended.", Math.floor(Date.parse(last.finished_at) / 1000));
    gauge("bubo_fetch_run_attempted", "Feeds attempted in the last run.", last.attempted);
    gauge("bubo_fetch_run_failed", "Feeds that failed in the last run.", last.failed);
    let byKind: Record<string, number> = {};
    try { byKind = JSON.parse(last.failed_by_kind || "{}"); } catch {}
    const kinds = Object.keys(byKind).sort();
    if (kinds.length) {
      out.push("# HELP bubo_fetch_run_failed_by_kind Failures in the last run by kind.", "# TYPE bubo_fetch_run_failed_by_kind gauge");
      for (const k of kinds) out.push(`bubo_fetch_run_failed_by_kind{kind="${k}"} ${byKind[k]}`);
    }
  }
  const states = db.query("SELECT COALESCE(SUM(fetch_state = 'stalled'), 0) s, COALESCE(SUM(fetch_state = 'disabled'), 0) d FROM feeds").get() as { s: number; d: number };
  gauge("bubo_fetch_feeds_stalled", "Feeds failing long enough to be probed once a day.", states.s);
  gauge("bubo_fetch_feeds_disabled", "Feeds no longer fetched automatically.", states.d);
  const hosts = (db.query("SELECT COUNT(DISTINCT host) c FROM feeds WHERE backoff_until > ? AND host <> ''").get(now.toISOString()) as { c: number }).c;
  gauge("bubo_fetch_hosts_rate_limited", "Hosts currently backing off after a 429.", hosts);
  const runs = (ops.query("SELECT COUNT(*) c FROM fetch_runs").get() as { c: number }).c;
  counter("bubo_fetch_runs_total", "Feed fetch runs on record.", runs);
  const failures = (ops.query("SELECT COALESCE(SUM(failed), 0) c FROM fetch_runs").get() as { c: number }).c;
  counter("bubo_fetch_failures_total", "Failed feed fetches over the runs on record.", failures);
  return out.join("\n") + "\n";
}

export function writeFetchMetrics(db: Database, path: string, now: Date = new Date()): void {
  const tmp = `${path}.tmp-${process.pid}`;
  writeFileSync(tmp, renderFetchMetrics(db, now));
  renameSync(tmp, path);
}
