import { Database } from "bun:sqlite";
import type { SessionContext } from "./context";

// Bubo Reader CE has no plans and no limits. These answer the questions
// shared code asks, always the same way.

export interface Limits {
  feedCap: number | null;
  savedCap: number | null;
  exports: boolean;
  updateNow: boolean;
  fullTextSearch: boolean;
  refreshMinutes: number;
  starredRetentionDays: number | null;
}

/** How often the worker is expected to run (the cron line in the README and entrypoint.sh). */
const REFRESH_MINUTES = 30;
/** Refreshing one feed by hand: at most once a minute, so a feed's server is never hammered. */
const SINGLE_REFRESH_FLOOR_SECONDS = 60;

const NONE: Limits = { feedCap: null, savedCap: null, exports: true, updateNow: true, fullTextSearch: true, refreshMinutes: REFRESH_MINUTES, starredRetentionDays: null };

export function limitsFor(_db: Database, _userId: string, _ctx: SessionContext): Limits { return NONE; }
export function feedRoom(_db: Database, _userId: string, _ctx: SessionContext): number | null { return null; }
export function savedRoom(_db: Database, _userId: string, _ctx: SessionContext, _replacing?: string): number | null { return null; }

/** Seconds until this reader may refresh one feed again; 0 = now. */
export function singleRefreshWait(_db: Database, _userId: string, _ctx: SessionContext, lastFetched: string | null, now: Date = new Date()): number {
  if (!lastFetched) return 0;
  const elapsed = (now.getTime() - Date.parse(lastFetched)) / 1000;
  return Math.max(0, Math.ceil(SINGLE_REFRESH_FLOOR_SECONDS - elapsed));
}

export function refreshWaitMessage(_db: Database, _userId: string, _ctx: SessionContext, _waitSeconds: number): string {
  return "Fetched less than a minute ago.";
}

/** When this reader's feeds are next due: the oldest fetch among their feeds plus the worker's interval, never before now. */
export function nextScheduledRefresh(db: Database, userId: string, _ctx: SessionContext, now: Date = new Date()): Date {
  const row = db.query(`
    SELECT MIN(f.last_fetched) AS earliest FROM feeds f
    JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0
  `).get(userId) as { earliest: string | null };
  if (!row.earliest) return now;
  return new Date(Math.max(new Date(row.earliest).getTime() + REFRESH_MINUTES * 60_000, now.getTime()));
}

/**
 * What a command may do with the machine it runs on. A file named on the
 * command line is read only when the command was typed on that machine (over
 * SSH the path would be the server's). A reader's own server may send to a
 * device on its network.
 */
export function fromHere(ctx: SessionContext): { readsFiles: boolean; sendsToDevices: boolean } {
  return { readsFiles: ctx.ownMachine === true, sendsToDevices: true };
}

// Never shown: nothing here is ever at a limit. Kept so shared code reads the same in every edition.
export const LIMIT_MESSAGES = { feeds: "", saved: "", exports: "", updateNow: "", searchTitles: "" };

export function importSkippedNote(_skipped: number): string { return ""; }

export function planSummary(_db: Database, _userId: string, _ctx: SessionContext): { plan: string; limits: string[] } {
  return { plan: "self-hosted (no limits)", limits: ["No plan limits apply."] };
}
