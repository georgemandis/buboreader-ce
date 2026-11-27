// The Home screen's numbers: the header summary, the Feeds delta line and
// the "new since your last visit" count.
import { Database } from "bun:sqlite";
import { getUserStats } from "../db/queries";
import { relativeAge } from "../render/dates";
import { plural } from "../render/plural";

export interface HomeSummary { unread: number; starred: number; feeds: number; refreshedAgo: string | null }

export function homeSummary(db: Database, userId: string, now: Date = new Date()): HomeSummary {
  const s = getUserStats(db, userId);
  const row = db.query(`
    SELECT MAX(f.last_fetched) AS last FROM subscriptions sub JOIN feeds f ON f.id = sub.feed_id WHERE sub.user_id = ?
  `).get(userId) as { last: string | null } | null;
  const refreshedAgo = row?.last ? relativeAge(row.last, now) || null : null;
  return { unread: s.unreadCount, starred: s.starredCount, feeds: s.feedCount, refreshedAgo };
}

export function summaryLine(s: HomeSummary): string {
  const parts = [`${s.unread} unread`, `${s.starred} starred`, plural(s.feeds, "feed")];
  if (s.refreshedAgo) parts.push(`refreshed ${s.refreshedAgo} ago`);
  return parts.join(" · ");
}

/** Failing feeds and feeds followed in the last 7 days. */
export function feedsDelta(db: Database, userId: string, now: Date = new Date()): { failing: { title: string; error: string }[]; added: string[] } {
  const since = new Date(now.getTime() - 7 * 86_400_000).toISOString().slice(0, 19).replace("T", " ");
  const rows = db.query(`
    SELECT COALESCE(f.title, f.url) AS title, f.last_error AS error, sub.added_at AS addedAt
    FROM subscriptions sub JOIN feeds f ON f.id = sub.feed_id
    WHERE sub.user_id = ? ORDER BY f.title COLLATE NOCASE
  `).all(userId) as { title: string; error: string | null; addedAt: string | null }[];
  return {
    failing: rows.filter(r => r.error).map(r => ({ title: r.title, error: r.error! })),
    added: rows.filter(r => r.addedAt && r.addedAt >= since).map(r => r.title),
  };
}

/** Unread posts published after `since` (an SQLite timestamp); 0 without a previous session. */
export function newSince(db: Database, userId: string, since: string | null): number {
  if (!since) return 0;
  const row = db.query(`
    SELECT COUNT(*) AS c FROM feed_items fi
    JOIN subscriptions sub ON sub.feed_id = fi.feed_id AND sub.user_id = ? AND COALESCE(sub.paused, 0) = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = sub.user_id
    WHERE (uis.read IS NULL OR uis.read = 0) AND datetime(fi.pub_date) > datetime(?)
  `).get(userId, since) as { c: number };
  return row.c;
}
