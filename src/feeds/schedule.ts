import { Database } from "bun:sqlite";
import { isFetchable } from "./outcome";

// Which feeds may be fetched right now. Never an address Bubo keeps for itself
// (`bubo:…`, imports/stars-place.ts). Then fetch health decides: a disabled feed
// never, a host that asked us to back off not yet, and a stalled feed exactly
// when its daily probe is due. Any rule about how often a reader's feeds are
// refreshed sits on top of this, with the caller.

export interface FeedToFetch { id: number; url: string; etag: string | null; lastModified: string | null }
/** A fetchable feed with the two facts a cadence rule needs. */
export interface ScheduledFeed extends FeedToFetch { lastFetched: string | null; fetchState: string }

type SchedRow = ScheduledFeed & { backoffUntil: string | null; nextProbeAfter: string | null };
const COLUMNS = `f.id, f.url, f.etag, f.last_modified AS lastModified, f.last_fetched AS lastFetched,
           f.fetch_state AS fetchState, f.backoff_until AS backoffUntil, f.next_probe_after AS nextProbeAfter`;
const scheduled = ({ backoffUntil: _bu, nextProbeAfter: _np, ...rest }: SchedRow): ScheduledFeed => rest;
export const toFetch = ({ lastFetched: _lf, fetchState: _fs, ...rest }: ScheduledFeed): FeedToFetch => rest;

/** Every feed with an unpaused subscription that fetch health allows right now. */
export function fetchableFeeds(db: Database, now: Date = new Date()): ScheduledFeed[] {
  const rows = db.query(`SELECT DISTINCT ${COLUMNS} FROM feeds f JOIN subscriptions s ON s.feed_id = f.id AND s.paused = 0 WHERE f.url NOT LIKE 'bubo:%'`).all() as SchedRow[];
  return rows.filter(r => isFetchable(r, now)).map(scheduled);
}

/** One reader's subscribed feeds that may be fetched right now ("update now", the CLI). No cadence rule: that is the caller's to apply. */
export function fetchableForUser(db: Database, userId: string, now: Date = new Date()): FeedToFetch[] {
  const rows = db.query(`SELECT DISTINCT ${COLUMNS} FROM feeds f JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0 WHERE f.url NOT LIKE 'bubo:%'`).all(userId) as SchedRow[];
  return rows.filter(r => isFetchable(r, now)).map(scheduled).map(toFetch);
}
