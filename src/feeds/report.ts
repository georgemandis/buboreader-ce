import { Database } from "bun:sqlite";
import { opsFor } from "../db/ops";
import { kindLabel } from "./failure-kind";
import { maskCredentials } from "./authenticated";

// The fetch-health report: what is dead, what is being rate-limited, what
// changed, and how the runs went. One structure, read by the admin command
// and the Monday email. Titles and subscriber counts come from bubo.db, the
// history from ops.db; the join happens here, by feed id.

export interface ReportFeed { feedId: number; title: string; url: string; host: string; since: string | null; kind: string | null; message: string | null; subscribers: number }

export interface FetchReport {
  since: string;
  until: string;
  days: number;
  feeds: number;
  subscriptions: number;
  runs: { count: number; unfinished: number; attempted: number; failed: number; longestSeconds: number };
  disabled: ReportFeed[];
  stalled: ReportFeed[];
  rateLimited: { host: string; attempts: number; feeds: number; backoffUntil: string | null }[];
  blocked: ReportFeed[];
  changed: { feedId: number; title: string; event: string; at: string; kind: string | null }[];
  flaky: (ReportFeed & { failures: number; kinds: string[] })[];
  topMessages: { message: string; count: number }[];
  historyStart: string | null;
  /** Whether ops.db holds any run at all (a fresh install has none, and that is not news). */
  everRan: boolean;
}

const D = 86400_000;

/** Digits become N, then the message is cut to 80 characters, so "HTTP 502" and "HTTP 503" count together. */
export function normalizeMessage(message: string): string {
  return message.replace(/\d/g, "N").replace(/\s+/g, " ").trim().slice(0, 80);
}

interface FeedInfo { id: number; title: string; url: string; host: string; fetch_state: string; state_since: string | null; last_error_kind: string | null; last_error: string | null; backoff_until: string | null; subscribers: number }

export function fetchReport(db: Database, now: Date = new Date(), days = 7): FetchReport {
  const ops = opsFor(db);
  const until = now.toISOString();
  const since = new Date(now.getTime() - days * D).toISOString();
  const feedRows = (db.query(`
    SELECT f.id, NULLIF(f.title, '') AS title, f.url, COALESCE(f.host, '') AS host, f.fetch_state, f.state_since, f.last_error_kind, f.last_error, f.backoff_until,
           (SELECT COUNT(*) FROM subscriptions s WHERE s.feed_id = f.id) AS subscribers
    FROM feeds f
  `).all() as FeedInfo[]).map(f => ({ ...f, title: f.title || maskCredentials(f.url) }));   // an untitled feed goes by its address, never with its credentials
  const byId = new Map(feedRows.map(f => [f.id, f]));
  const info = (f: FeedInfo): ReportFeed => ({ feedId: f.id, title: f.title, url: f.url, host: f.host, since: f.state_since, kind: f.last_error_kind, message: f.last_error, subscribers: f.subscribers });
  const sortBySince = (a: ReportFeed, b: ReportFeed) => (a.since ?? "").localeCompare(b.since ?? "") || a.title.localeCompare(b.title);

  const disabled = feedRows.filter(f => f.fetch_state === "disabled").map(info).sort(sortBySince);
  const stalled = feedRows.filter(f => f.fetch_state === "stalled").map(info).sort(sortBySince);

  const failures = ops.query("SELECT feed_id, host, at, kind, message FROM fetch_failures WHERE at >= ? AND at < ? ORDER BY at").all(since, until) as { feed_id: number; host: string; at: string; kind: string; message: string }[];

  const limitedHosts = new Map<string, number>();
  for (const f of failures) if (f.kind === "rate_limited") limitedHosts.set(f.host, (limitedHosts.get(f.host) ?? 0) + 1);
  const rateLimited = [...limitedHosts.entries()].map(([host, attempts]) => {
    const onHost = feedRows.filter(f => f.host === host);
    const backoff = onHost.map(f => f.backoff_until).filter((b): b is string => !!b && b > until).sort().pop() ?? null;
    return { host, attempts, feeds: onHost.length, backoffUntil: backoff };
  }).sort((a, b) => b.attempts - a.attempts || a.host.localeCompare(b.host));

  const blockedIds = new Set(failures.filter(f => f.kind === "blocked").map(f => f.feed_id));
  const blocked = [...blockedIds].map(id => byId.get(id)).filter((f): f is FeedInfo => !!f).map(f => {
    const last = failures.filter(x => x.feed_id === f.id && x.kind === "blocked").pop()!;
    return { ...info(f), since: last.at, kind: "blocked", message: last.message };
  }).sort(sortBySince);

  const events = ops.query("SELECT feed_id, at, event, kind FROM fetch_events WHERE at >= ? AND at < ? ORDER BY at").all(since, until) as { feed_id: number; at: string; event: string; kind: string | null }[];
  const changed = events.map(e => ({ feedId: e.feed_id, title: byId.get(e.feed_id)?.title ?? `feed ${e.feed_id}`, event: e.event, at: e.at, kind: e.kind }));

  const perFeed = new Map<number, { failures: number; kinds: Set<string> }>();
  for (const f of failures) {
    if (f.kind === "rate_limited") continue;
    const e = perFeed.get(f.feed_id) ?? { failures: 0, kinds: new Set<string>() };
    e.failures++; e.kinds.add(f.kind); perFeed.set(f.feed_id, e);
  }
  const flaky = [...perFeed.entries()]
    .map(([id, e]) => ({ f: byId.get(id), e }))
    .filter((x): x is { f: FeedInfo; e: { failures: number; kinds: Set<string> } } => !!x.f && x.f.fetch_state === "live")
    .map(({ f, e }) => ({ ...info(f), failures: e.failures, kinds: [...e.kinds].sort() }))
    .sort((a, b) => b.failures - a.failures || a.title.localeCompare(b.title));

  const messageCounts = new Map<string, number>();
  for (const f of failures) { const m = normalizeMessage(f.message); messageCounts.set(m, (messageCounts.get(m) ?? 0) + 1); }
  const topMessages = [...messageCounts.entries()].map(([message, count]) => ({ message, count })).sort((a, b) => b.count - a.count || a.message.localeCompare(b.message)).slice(0, 5);

  const runRows = ops.query("SELECT started_at, finished_at, attempted, failed FROM fetch_runs WHERE started_at >= ? AND started_at < ?").all(since, until) as { started_at: string; finished_at: string | null; attempted: number; failed: number }[];
  const runs = {
    count: runRows.length,
    unfinished: runRows.filter(r => !r.finished_at).length,
    attempted: runRows.reduce((n, r) => n + (r.attempted ?? 0), 0),
    failed: runRows.reduce((n, r) => n + (r.failed ?? 0), 0),
    longestSeconds: runRows.reduce((m, r) => r.finished_at ? Math.max(m, Math.round((Date.parse(r.finished_at) - Date.parse(r.started_at)) / 1000)) : m, 0),
  };
  const oldest = (ops.query("SELECT MIN(started_at) m FROM fetch_runs").get() as { m: string | null }).m;
  const historyStart = oldest && oldest > since ? oldest : null;

  return {
    since, until, days,
    feeds: feedRows.length,
    subscriptions: (db.query("SELECT COUNT(*) c FROM subscriptions").get() as { c: number }).c,
    runs, disabled, stalled, rateLimited, blocked, changed, flaky, topMessages, historyStart,
    everRan: oldest !== null,
  };
}

/** A week with no runs at all, on an instance that has run before, or a run that died: cron is the story. */
export function runsAreNews(r: FetchReport): boolean {
  return (r.runs.count === 0 && r.historyStart === null && r.everRan) || r.runs.unfinished > 0;
}

/** Sections 1 to 5 carry news, and so does a dead or dying worker; flaky feeds and run stats alone do not warrant an email. */
export function reportHasNews(r: FetchReport): boolean {
  return r.disabled.length + r.stalled.length + r.rateLimited.length + r.blocked.length + r.changed.length > 0 || runsAreNews(r);
}

export function reportSubject(r: FetchReport): string {
  const parts = [
    r.disabled.length ? `${r.disabled.length} disabled` : "",
    r.stalled.length ? `${r.stalled.length} stalled` : "",
    r.rateLimited.length ? `${r.rateLimited.length} rate-limited host${r.rateLimited.length === 1 ? "" : "s"}` : "",
    r.blocked.length ? `${r.blocked.length} blocked` : "",
    !r.disabled.length && !r.stalled.length && !r.rateLimited.length && !r.blocked.length && r.changed.length ? `${r.changed.length} changed` : "",
    r.runs.count === 0 && r.everRan && r.historyStart === null ? "no runs this week" : "",
    r.runs.unfinished ? `${r.runs.unfinished} run${r.runs.unfinished === 1 ? "" : "s"} did not finish` : "",
  ].filter(Boolean);
  return `Bubo fetch report: ${parts.length ? parts.join(", ") : "nothing to report"}`;
}

const day = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "-");
const hhmm = (iso: string) => iso.slice(11, 16);
const pad = (s: string | number, w: number) => String(s).padEnd(w);
const cut = (s: string, w: number) => (s.length > w ? s.slice(0, w - 1) + "…" : s);

function feedLines(rows: ReportFeed[], sinceLabel: string): string[] {
  return rows.map(f => `  ${pad(cut(f.title, 36), 36)}  ${pad(cut(f.host, 28), 28)}  ${sinceLabel} ${day(f.since)}  ${kindLabel(f.kind)}${f.message ? `: ${cut(f.message, 50)}` : ""}  ${f.subscribers} reader${f.subscribers === 1 ? "" : "s"}  (#${f.feedId})`);
}

export function renderReport(r: FetchReport): string {
  const out: string[] = [];
  out.push(`Fetch health, last ${r.days} day${r.days === 1 ? "" : "s"} (${day(r.since)} to ${day(r.until)}): ${r.feeds} feeds, ${r.subscriptions} subscriptions`);
  if (r.historyStart) out.push(`History starts ${day(r.historyStart)}.`);
  if (r.runs.count === 0) out.push("", "No runs recorded in this window.");
  if (r.disabled.length) out.push("", `Disabled (${r.disabled.length})`, ...feedLines(r.disabled, "since"));
  if (r.stalled.length) out.push("", `Stalled (${r.stalled.length})`, ...feedLines(r.stalled, "since"));
  if (r.rateLimited.length) {
    out.push("", "Rate-limited this week");
    for (const h of r.rateLimited) out.push(`  ${pad(cut(h.host, 36), 36)}  ${h.attempts} × 429  ${h.feeds} feed${h.feeds === 1 ? "" : "s"}${h.backoffUntil ? `  waiting until ${day(h.backoffUntil)} ${hhmm(h.backoffUntil)} UTC` : ""}`);
  }
  if (r.blocked.length) out.push("", "Blocked this week", ...feedLines(r.blocked, "last"));
  if (r.changed.length) {
    out.push("", "Changed this week");
    for (const c of r.changed) out.push(`  ${day(c.at)}  ${pad(c.event, 8)}  ${cut(c.title, 40)}${c.kind ? `  (${kindLabel(c.kind)})` : ""}  (#${c.feedId})`);
  }
  if (r.flaky.length) {
    out.push("", "Flaky this week");
    for (const f of r.flaky) out.push(`  ${pad(cut(f.title, 36), 36)}  ${pad(cut(f.host, 28), 28)}  ${f.failures} failure${f.failures === 1 ? "" : "s"}: ${f.kinds.map(kindLabel).join(", ")}  (#${f.feedId})`);
  }
  if (r.runs.count > 0) {
    out.push("", "Runs");
    const rate = r.runs.attempted ? `${((r.runs.failed / r.runs.attempted) * 100).toFixed(1)}%` : "-";
    out.push(`  ${r.runs.count} run${r.runs.count === 1 ? "" : "s"}${r.runs.unfinished ? `, ${r.runs.unfinished} did not finish` : ""}; ${r.runs.attempted} fetches, ${r.runs.failed} failed (${rate}); longest run ${r.runs.longestSeconds}s`);
    if (r.topMessages.length) {
      out.push("  Top errors:");
      for (const m of r.topMessages) out.push(`    ${pad(m.count, 5)} ${m.message}`);
    }
  }
  return out.join("\n");
}
