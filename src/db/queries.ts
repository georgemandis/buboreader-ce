import { hasCredentials, AuthenticatedFeedError } from "../feeds/authenticated";
import { runtime } from "../runtime";
import { runSearch } from "../search/run";
import { Database } from "bun:sqlite";
import { cleanDisplayName } from "../render/labels";
import { stampConnection, forgetItems, forgetFeeds } from "../edition/store";
import { filterPosts } from "../screens/post-filter";
import type { PostWithState } from "../types";
import { htmlToMarkdown } from "../render/html-to-md";
import { cleanTitle } from "../feeds/clean-title";
import { hostOf } from "../feeds/failure-kind";

// Creates the user row if needed. A reader is a member from the start unless
// the edition says they still have to join (`member: false`).
export function ensureUser(db: Database, userId: string, opts: { member?: boolean } = {}): void {
  db.run("INSERT OR IGNORE INTO users (id) VALUES (?)", [userId]);
  if (opts.member !== false) db.run("UPDATE users SET member_since = COALESCE(member_since, CURRENT_TIMESTAMP) WHERE id = ?", [userId]);
}

export function isMember(db: Database, userId: string): boolean {
  const row = db.query("SELECT member_since FROM users WHERE id = ?").get(userId) as { member_since: string | null } | null;
  return !!row?.member_since;
}

export function touchSession(db: Database, userId: string, sshUser: string | null = null, sshIp: string | null = null): void {
  db.run("UPDATE users SET last_seen = CURRENT_TIMESTAMP, session_count = COALESCE(session_count, 0) + 1 WHERE id = ?", [userId]);
  stampConnection(db, userId, sshUser, sshIp);
}

/** The previous TUI session's start, then stamp this one. */
export function readAndStampTuiSession(db: Database, userId: string): string | null {
  const row = db.query("SELECT last_tui_at FROM users WHERE id = ?").get(userId) as { last_tui_at: string | null } | null;
  db.run("UPDATE users SET last_tui_at = CURRENT_TIMESTAMP WHERE id = ?", [userId]);
  return row?.last_tui_at ?? null;
}

/** Member-chosen name: pure decoration, cleaned and capped; empty clears. Returns what was stored. */
export function setDisplayName(db: Database, userId: string, name: string): string {
  const clean = cleanDisplayName(name);
  db.run("UPDATE users SET display_name = ? WHERE id = ?", [clean || null, userId]);
  return clean;
}

export function getDisplayName(db: Database, userId: string): string | null {
  return (db.query("SELECT display_name FROM users WHERE id = ?").get(userId) as { display_name: string | null } | null)?.display_name ?? null;
}

export function addFeed(
  db: Database,
  userId: string,
  url: string,
  title: string,
  siteUrl: string | null,
  category: string = "uncategorized"
): number {
  // The last line of defense: every way in checks first and says so kindly; nothing may store such a URL (feeds/authenticated.ts).
  if (hasCredentials(url)) throw new AuthenticatedFeedError(url);
  return db.transaction(() => {
    db.run(
      "INSERT OR IGNORE INTO feeds (url, title, site_url, host) VALUES (?, ?, ?, ?)",
      [url, title, siteUrl, hostOf(url)]
    );
    const feed = db.query("SELECT id FROM feeds WHERE url = ?").get(url) as { id: number };
    db.run(
      "INSERT OR IGNORE INTO subscriptions (user_id, feed_id, category) VALUES (?, ?, ?)",
      [userId, feed.id, category]
    );
    return feed.id;
  })();
}

export function removeFeed(db: Database, userId: string, url: string): void {
  const feed = db.query("SELECT id FROM feeds WHERE url = ?").get(url) as { id: number } | null;
  if (!feed) return;
  db.run("DELETE FROM subscriptions WHERE user_id = ? AND feed_id = ?", [userId, feed.id]);
}

export interface SubscriptionRow {
  id: number;
  feedId: number;
  url: string;
  title: string;
  siteUrl: string | null;
  category: string;
  lastFetched: string | null;
  lastError: string | null;
  paused: number;   // 1 = paused by the free-tier lapse rule (hosted only)
  fetchState: "live" | "stalled" | "disabled";
  stateSince: string | null;
  lastErrorKind: string | null;
  backoffUntil: string | null;
  host: string;
}

export function getUserSubscriptions(db: Database, userId: string): SubscriptionRow[] {
  return db.query(`
    SELECT s.id, s.feed_id as feedId, f.url, f.title, f.site_url as siteUrl,
           s.category, f.last_fetched as lastFetched, f.last_error as lastError,
           COALESCE(s.paused, 0) as paused,
           f.fetch_state AS fetchState, f.state_since AS stateSince, f.last_error_kind AS lastErrorKind,
           f.backoff_until AS backoffUntil, COALESCE(f.host, '') AS host
    FROM subscriptions s
    JOIN feeds f ON s.feed_id = f.id
    WHERE s.user_id = ?
    ORDER BY s.category, f.title
  `).all(userId) as SubscriptionRow[];
}

/** Unread items per subscribed feed (feeds with no items map to 0). */
export function getUnreadCountsByFeed(db: Database, userId: string): Map<number, number> {
  const rows = db.query(`
    SELECT s.feed_id AS feedId,
           COUNT(CASE WHEN fi.id IS NOT NULL AND (uis.read IS NULL OR uis.read = 0) THEN 1 END) AS unread
    FROM subscriptions s
    LEFT JOIN feed_items fi ON fi.feed_id = s.feed_id
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = s.user_id
    WHERE s.user_id = ?
    GROUP BY s.feed_id
  `).all(userId) as { feedId: number; unread: number }[];
  return new Map(rows.map(r => [r.feedId, r.unread]));
}

export interface RawFeedItem {
  guid: string;
  title: string;
  link: string;
  content: string;
  summary: string;
  pubDate: string;
  author: string;
  imageUrl: string | null;
}

/**
 * Inserts the items this feed does not have yet; returns how many were new.
 *
 * Two rules keep this safe with the worker, the TUI and the CLI all writing
 * the same file: the markdown conversion (slow) happens before the
 * transaction, so the write lock is held for milliseconds; and the
 * transaction is IMMEDIATE, so it takes the write lock before it reads. A
 * deferred transaction that reads first and then writes fails with
 * SQLITE_BUSY_SNAPSHOT the moment anyone else commits in between, and
 * busy_timeout cannot help it.
 */
export function upsertFeedItems(db: Database, feedId: number, items: RawFeedItem[]): number {
  const exists = db.prepare("SELECT 1 FROM feed_items WHERE feed_id = ? AND guid = ?");
  const stmt = db.prepare(`
    INSERT OR IGNORE INTO feed_items (feed_id, guid, title, link, content, summary, pub_date, author, image_url, content_md)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  // Skip the (expensive) markdown conversion for items we already have — the
  // cron worker re-sees mostly-unchanged feeds every 30 minutes. This read is
  // outside the transaction on purpose; the INSERT OR IGNORE inside it is
  // what decides, so a race only costs a conversion.
  const fresh = items.filter(item => !exists.get(feedId, item.guid));
  if (fresh.length === 0) return 0;
  const rows = fresh.map(item => [feedId, item.guid, item.title, item.link, item.content, item.summary, item.pubDate, item.author, item.imageUrl, htmlToMarkdown(item.content || item.summary || "")] as const);
  let inserted = 0;
  withBusyRetry(() => {
    inserted = 0;
    db.transaction(() => {
      for (const r of rows) {
        if (exists.get(feedId, r[1])) continue;
        stmt.run(...r);
        inserted++;   // not `.changes`: FTS triggers inflate it
      }
    }).immediate();
  });
  return inserted;
}

/**
 * Runs a write that may meet SQLITE_BUSY (another process held the lock past
 * busy_timeout) a few times before giving up. Not for BUSY_SNAPSHOT: that one
 * means a transaction read before it wrote, which is a bug to fix, not retry.
 */
export function withBusyRetry<T>(fn: () => T, attempts = 3): T {
  for (let i = 1; ; i++) {
    try { return fn(); }
    catch (err) {
      const code = (err as { code?: string }).code;
      if (code !== "SQLITE_BUSY" || i >= attempts) throw err;
      runtime.busyWait(50 * i);   // a real pause alone; none in a session host
    }
  }
}

function buildPostWhereClause(opts: { filter: "unread" | "starred" | "all"; feedId?: number; category?: string }, params: (string | number)[]): string {
  const conditions: string[] = [];

  if (opts.filter === "unread") {
    conditions.push("(uis.read IS NULL OR uis.read = 0)");
  } else if (opts.filter === "starred") {
    conditions.push("uis.starred = 1");
  }

  if (opts.feedId !== undefined) {
    conditions.push("fi.feed_id = ?");
    params.push(opts.feedId);
  }

  if (opts.category !== undefined) {
    conditions.push("s.category = ?");
    params.push(opts.category);
  }

  return conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";
}

/** The version this member last ran the TUI with (null before 0.17.0), stamped with `version` now. */
export function readAndStampVersion(db: Database, userId: string, version: string): string | null {
  const row = db.query("SELECT last_version FROM users WHERE id = ?").get(userId) as { last_version: string | null } | null;
  db.run("UPDATE users SET last_version = ? WHERE id = ?", [version, userId]);
  return row?.last_version ?? null;
}

/** The post a drained session was on, to put Home's cursor back on it. */
export function setResumePost(db: Database, userId: string, postId: number | null): void {
  db.run("UPDATE users SET resume_post_id = ? WHERE id = ?", [postId, userId]);
}

/** Reads and clears the resume post, so it is used once. */
export function takeResumePost(db: Database, userId: string): number | null {
  const row = db.query("SELECT resume_post_id FROM users WHERE id = ?").get(userId) as { resume_post_id: number | null } | null;
  if (row?.resume_post_id == null) return null;
  db.run("UPDATE users SET resume_post_id = NULL WHERE id = ?", [userId]);
  return row.resume_post_id;
}

// A post with no title can be listed by its first words (Settings → Untitled
// posts). That needs the start of its text, which means reading post bodies:
// only for untitled rows, and only when the caller asks (`excerpts`), so the
// ordinary list and the unread counts built on it stay light.
const EXCERPT = `CASE WHEN fi.title IS NULL OR fi.title = '' OR fi.title = '(untitled)'
                THEN substr(COALESCE(NULLIF(fi.summary, ''), fi.content, ''), 1, 600) ELSE '' END`;
const postListSelect = (excerpts = false) => `
    SELECT fi.id, fi.feed_id as feedId, fi.guid, fi.title, fi.link,
           '' as content, '' as summary,
           ${excerpts ? EXCERPT : "''"} as excerpt,
           fi.pub_date as pubDate, fi.author, fi.image_url as imageUrl,
           COALESCE(uis.read, 0) as read,
           COALESCE(uis.starred, 0) as starred,
           f.title as feedTitle,
           s.category
    FROM feed_items fi
    JOIN feeds f ON fi.feed_id = f.id
    JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = ?`;

/** One post in the list row shape, or null when it is gone or not among the user's subscriptions. */
export function getUserPost(db: Database, userId: string, postId: number, opts: { excerpts?: boolean } = {}): PostWithState | null {
  return (db.query(`${postListSelect(opts.excerpts)} WHERE fi.id = ?`).get(userId, userId, postId) as PostWithState | null) ?? null;
}

// Lightweight list query — no content/summary columns
export function getUserPostList(
  db: Database,
  userId: string,
  opts: { filter: "unread" | "starred" | "all"; feedId?: number; category?: string; /** Also load the start of the text of untitled posts. */ excerpts?: boolean }
): PostWithState[] {
  const params: (string | number)[] = [userId, userId];
  const where = buildPostWhereClause(opts, params);

  return db.query(`${postListSelect(opts.excerpts)}
    ${where}
    ORDER BY fi.pub_date DESC
  `).all(...params) as PostWithState[];
}

/** A post as a published feed needs it: the feed URL and the star time. `content`/`summary` are empty here; `loadPostContent` fills them for the few items a feed emits. */
export interface PublishablePost extends PostWithState { feedUrl: string; starredAt: string | null }

/** Every post from the user's current (unpaused) subscriptions, read or unread, newest first, without bodies. Published feeds filter and reorder this. */
export function getPostsForPublishing(db: Database, userId: string): PublishablePost[] {
  return db.query(`
    SELECT fi.id, fi.feed_id as feedId, fi.guid, fi.title, fi.link, '' as content,
           '' as summary, fi.pub_date as pubDate, fi.author, fi.image_url as imageUrl,
           COALESCE(uis.read, 0) as read,
           COALESCE(uis.starred, 0) as starred,
           uis.starred_at as starredAt,
           f.title as feedTitle,
           f.url as feedUrl,
           s.category
    FROM feed_items fi
    JOIN feeds f ON fi.feed_id = f.id
    JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = ?
    ORDER BY fi.pub_date DESC, fi.id DESC
  `).all(userId, userId) as PublishablePost[];
}

/** Bodies for a handful of items, by id. */
export function loadPostContent(db: Database, ids: number[]): Map<number, { content: string; summary: string }> {
  const out = new Map<number, { content: string; summary: string }>();
  if (ids.length === 0) return out;
  const rows = db.query(`SELECT id, COALESCE(content, '') AS content, COALESCE(summary, '') AS summary FROM feed_items WHERE id IN (${ids.map(() => "?").join(",")})`).all(...ids) as { id: number; content: string; summary: string }[];
  for (const r of rows) out.set(r.id, { content: r.content, summary: r.summary });
  return out;
}

// Full query with content — kept for search and CLI
export function getUserPosts(
  db: Database,
  userId: string,
  opts: { filter: "unread" | "starred" | "all"; feedId?: number; category?: string }
): PostWithState[] {
  const params: (string | number)[] = [userId, userId];
  const where = buildPostWhereClause(opts, params);

  return db.query(`
    SELECT fi.id, fi.feed_id as feedId, fi.guid, fi.title, fi.link, fi.content,
           fi.summary, fi.pub_date as pubDate, fi.author, fi.image_url as imageUrl,
           COALESCE(uis.read, 0) as read,
           COALESCE(uis.starred, 0) as starred,
           f.title as feedTitle,
           s.category
    FROM feed_items fi
    JOIN feeds f ON fi.feed_id = f.id
    JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = ?
    ${where}
    ORDER BY fi.pub_date DESC
  `).all(...params) as PostWithState[];
}

export interface ExportOpts {
  today?: boolean;
  since?: string;   // YYYY-MM-DD
  feed?: string;    // case-insensitive substring of feed title, or a feed's full address (contains ://) for an exact match
  starred?: boolean;
  unread?: boolean;
  post?: number;    // exact feed_items.id — overrides all other filters
}

export function getPostsForExport(db: Database, userId: string, opts: ExportOpts): PostWithState[] {
  const conditions: string[] = [];
  const params: (string | number)[] = [userId, userId];

  if (opts.post !== undefined) {
    conditions.push("fi.id = ?");
    params.push(opts.post);
  } else {
    if (opts.since) {
      conditions.push("date(fi.pub_date) >= date(?)");
      params.push(opts.since);
    } else if (opts.today || !opts.starred) {
      conditions.push("date(fi.pub_date) = date('now')");
    }
    if (opts.feed) {
      const feed = opts.feed.trim();
      if (feed.includes("://")) { conditions.push("f.url = ?"); params.push(feed); }
      else { conditions.push("LOWER(f.title) LIKE '%' || LOWER(?) || '%'"); params.push(opts.feed); }
    }
    if (opts.starred) conditions.push("uis.starred = 1");
    if (opts.unread) conditions.push("(uis.read IS NULL OR uis.read = 0)");
  }

  const where = conditions.length > 0 ? "WHERE " + conditions.join(" AND ") : "";

  return db.query(`
    SELECT fi.id, fi.feed_id as feedId, fi.guid, fi.title, fi.link, fi.content,
           fi.summary, fi.pub_date as pubDate, fi.author, fi.image_url as imageUrl,
           COALESCE(uis.read, 0) as read,
           COALESCE(uis.starred, 0) as starred,
           f.title as feedTitle,
           s.category
    FROM feed_items fi
    JOIN feeds f ON fi.feed_id = f.id
    JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = ?
    ${where}
    ORDER BY f.title, fi.pub_date ASC
  `).all(...params) as PostWithState[];
}

// Listeners for star/read changes (the published-feed rewrite scheduler). A
// listener that throws never breaks the write.
type ItemStateListener = (userId: string) => void;
const itemStateListeners = new Set<ItemStateListener>();
export function onItemStateChange(listener: ItemStateListener): () => void {
  itemStateListeners.add(listener);
  return () => { itemStateListeners.delete(listener); };
}
const notifyItemState = (userId: string): void => { for (const l of itemStateListeners) { try { l(userId); } catch {} } };

/**
 * Mark read/unread. `opened` means a deliberate open (Enter, click, linger):
 * it stamps `opened_at` once, the first time, and never clears it. Popular's
 * ranking reads `opened_at`; `m`, Shift+M and the CLI never pass `opened`.
 */
export function setRead(db: Database, userId: string, itemId: number, read: boolean, opts: { opened?: boolean } = {}): void {
  const opened = read && opts.opened ? 1 : 0;
  db.run(`
    INSERT INTO user_item_state (user_id, item_id, read, read_at, opened_at)
    VALUES (?, ?, ?, CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END, CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END)
    ON CONFLICT(user_id, item_id) DO UPDATE SET
      read = excluded.read,
      read_at = excluded.read_at,
      opened_at = COALESCE(user_item_state.opened_at, excluded.opened_at)
  `, [userId, itemId, read ? 1 : 0, read ? 1 : 0, opened]);
  notifyItemState(userId);
}

export function setStarred(db: Database, userId: string, itemId: number, starred: boolean): void {
  db.run(`
    INSERT INTO user_item_state (user_id, item_id, starred, starred_at)
    VALUES (?, ?, ?, CASE WHEN ? THEN CURRENT_TIMESTAMP ELSE NULL END)
    ON CONFLICT(user_id, item_id) DO UPDATE SET
      starred = excluded.starred,
      starred_at = excluded.starred_at
  `, [userId, itemId, starred ? 1 : 0, starred ? 1 : 0]);
  notifyItemState(userId);
}

/**
 * Turn free text into an FTS5 query that cannot fail to parse: each
 * whitespace-separated token becomes a quoted phrase (inner quotes doubled),
 * tokens are ANDed. Punctuation such as ?, *, -, : and parentheses is literal.
 */
export function ftsQuery(text: string): string {
  const tokens = text.split(/\s+/).map(t => t.replace(/"/g, "").trim()).filter(Boolean);
  if (tokens.length === 0) return '""';
  return tokens.map(t => `"${t.replace(/"/g, '""')}"`).join(" ");
}

export function searchPosts(db: Database, userId: string, query: string): PostWithState[] {
  return db.query(`
    SELECT fi.id, fi.feed_id as feedId, fi.guid, fi.title, fi.link, fi.content,
           fi.summary, fi.pub_date as pubDate, fi.author, fi.image_url as imageUrl,
           COALESCE(uis.read, 0) as read,
           COALESCE(uis.starred, 0) as starred,
           f.title as feedTitle,
           s.category
    FROM feed_items_fts fts
    JOIN feed_items fi ON fi.id = fts.rowid
    JOIN feeds f ON fi.feed_id = f.id
    JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = ?
    WHERE feed_items_fts MATCH ?
    ORDER BY fts.rank
  `).all(userId, userId, ftsQuery(query)) as PostWithState[];
}

/**
 * Candidates for a search made of operators alone (`feed:kottke is:starred`,
 * `-apple`): the reader's posts, newest first, already narrowed by every
 * clause SQL can express. Post content is selected only when the caller needs
 * it (a bare `-word` in a full-text search); loading twenty thousand bodies
 * to throw most away is the kind of work a shared process cannot afford.
 */
export function searchCandidates(db: Database, userId: string, clauses: { negate: boolean; field: string | null; value: string }[], opts: { content: boolean; limit: number }): PostWithState[] {
  const alias: Record<string, string> = { from: "feed", cat: "category" };
  const where: string[] = [];
  const params: (string | number)[] = [userId, userId];
  for (const c of clauses) {
    if (!c.field) continue;
    const field = alias[c.field] ?? c.field;
    let expr: string | null = null;
    // SQLite's lower() folds ASCII only, so a clause with any other character is left to the matcher that runs afterward.
    const text = field === "feed" ? "f.title" : field === "title" ? "fi.title" : field === "category" ? "s.category" : null;
    if (text) {
      if (!/^[\x00-\x7f]*$/.test(c.value)) continue;
      expr = `instr(lower(COALESCE(${text}, '')), ?) > 0`; params.push(c.value);
    }
    else if (field === "is") expr = c.value === "read" ? "COALESCE(uis.read, 0) = 1" : c.value === "unread" ? "COALESCE(uis.read, 0) = 0" : c.value === "starred" ? "COALESCE(uis.starred, 0) = 1" : "0";
    if (expr) where.push(c.negate ? `NOT (${expr})` : expr);
  }
  params.push(opts.limit);
  return db.query(`
    SELECT fi.id, fi.feed_id as feedId, fi.guid, fi.title, fi.link,
           ${opts.content ? "fi.content, fi.summary" : "'' as content, '' as summary"},
           fi.pub_date as pubDate, fi.author, fi.image_url as imageUrl,
           COALESCE(uis.read, 0) as read,
           COALESCE(uis.starred, 0) as starred,
           f.title as feedTitle,
           s.category
    FROM feed_items fi
    JOIN feeds f ON fi.feed_id = f.id
    JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = ?
    ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
    ORDER BY fi.pub_date DESC, fi.id DESC
    LIMIT ?
  `).all(...params) as PostWithState[];
}

// Free-tier search: title substring only (no FTS), newest first.
export function searchTitles(db: Database, userId: string, query: string): PostWithState[] {
  return db.query(`
    SELECT fi.id, fi.feed_id as feedId, fi.guid, fi.title, fi.link, fi.content,
           fi.summary, fi.pub_date as pubDate, fi.author, fi.image_url as imageUrl,
           COALESCE(uis.read, 0) as read,
           COALESCE(uis.starred, 0) as starred,
           f.title as feedTitle,
           s.category
    FROM feed_items fi
    JOIN feeds f ON fi.feed_id = f.id
    JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? AND s.paused = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = ?
    WHERE LOWER(fi.title) LIKE '%' || LOWER(?) || '%'
    ORDER BY fi.pub_date DESC
    LIMIT 200
  `).all(userId, userId, query) as PostWithState[];
}

export interface UserStats {
  feedCount: number;
  postCount: number;
  unreadCount: number;
  starredCount: number;
}

export function getUserStats(db: Database, userId: string): UserStats {
  const feedCount = (db.query(
    "SELECT COUNT(*) as c FROM subscriptions WHERE user_id = ?"
  ).get(userId) as { c: number }).c;

  const postCount = (db.query(`
    SELECT COUNT(*) as c FROM feed_items fi
    JOIN subscriptions s ON s.feed_id = fi.feed_id AND s.user_id = ? AND s.paused = 0
  `).get(userId) as { c: number }).c;

  const unreadCount = (db.query(`
    SELECT COUNT(*) as c FROM feed_items fi
    JOIN subscriptions s ON s.feed_id = fi.feed_id AND s.user_id = ? AND s.paused = 0
    LEFT JOIN user_item_state uis ON uis.item_id = fi.id AND uis.user_id = ?
    WHERE uis.read IS NULL OR uis.read = 0
  `).get(userId, userId) as { c: number }).c;

  const starredCount = (db.query(`
    SELECT COUNT(*) as c FROM user_item_state
    WHERE user_id = ? AND starred = 1
  `).get(userId) as { c: number }).c;

  return { feedCount, postCount, unreadCount, starredCount };
}

export function getUserCategories(db: Database, userId: string): string[] {
  const rows = db.query(
    "SELECT DISTINCT category FROM subscriptions WHERE user_id = ? ORDER BY category"
  ).all(userId) as { category: string }[];
  return rows.map(r => r.category);
}

export function updateFeedMeta(
  db: Database,
  feedId: number,
  meta: { lastFetched?: string; lastError?: string | null; etag?: string | null; lastModified?: string | null; url?: string; title?: string }
): void {
  const sets: string[] = [];
  const params: (string | number | null)[] = [];

  if (meta.lastFetched !== undefined) { sets.push("last_fetched = ?"); params.push(meta.lastFetched); }
  if (meta.lastError !== undefined) { sets.push("last_error = ?"); params.push(meta.lastError); }
  if (meta.etag !== undefined) { sets.push("etag = ?"); params.push(meta.etag); }
  if (meta.lastModified !== undefined) { sets.push("last_modified = ?"); params.push(meta.lastModified); }
  if (meta.url !== undefined) { sets.push("url = ?"); params.push(meta.url); }
  if (meta.title !== undefined) { sets.push("title = ?"); params.push(meta.title); }

  if (sets.length === 0) return;
  params.push(feedId);
  db.run(`UPDATE feeds SET ${sets.join(", ")} WHERE id = ?`, params);
}

// Convert stored HTML to markdown for rows ingested before content_md existed
// (or that failed conversion). Returns the number of rows updated. Bounded by
// `limit` so a cron run never monopolises the CPU; call repeatedly to finish.
export function backfillContentMd(db: Database, limit: number = 500): number {
  const rows = db.query(
    "SELECT id, content, summary FROM feed_items WHERE content_md IS NULL LIMIT ?"
  ).all(limit) as { id: number; content: string | null; summary: string | null }[];
  const update = db.prepare("UPDATE feed_items SET content_md = ? WHERE id = ?");
  const run = db.transaction(() => {
    for (const r of rows) update.run(htmlToMarkdown(r.content || r.summary || ""), r.id);
  });
  run();
  return rows.length;
}

// One-off repair for rows ingested before titles were cleaned at ingest.
// Idempotent and cheap (a read over all titles, writes only for changed ones).
export function normalizeTitles(db: Database): number {
  const rows = db.query("SELECT id, title FROM feed_items").all() as { id: number; title: string }[];
  const update = db.prepare("UPDATE feed_items SET title = ? WHERE id = ?");
  let changed = 0;
  db.transaction(() => {
    for (const r of rows) {
      const clean = cleanTitle(r.title ?? "");
      if (clean !== r.title) { update.run(clean, r.id); changed++; }
    }
  }).immediate();
  return changed;
}

// Per-user preferences (e.g. "mouse" = "on"/"off"). Null when unset.
export function getUserSetting(db: Database, userId: string, key: string): string | null {
  const row = db.query("SELECT value FROM user_settings WHERE user_id = ? AND key = ?").get(userId, key) as { value: string } | null;
  return row?.value ?? null;
}

export function setUserSetting(db: Database, userId: string, key: string, value: string): void {
  db.run(
    "INSERT INTO user_settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value",
    [userId, key, value]
  );
}

/** How long an unstarred post is kept, by its date: pruneOldItems deletes what is older. */
export const KEEP_DAYS = 90;

/**
 * The items of a fetched feed that are inside the keep window. A feed that
 * still lists older posts would otherwise have them inserted on every fetch
 * and deleted again by the next prune. Undated items stay; so does anything
 * whose date cannot be read.
 */
export function withinKeep<T extends { pubDate: string }>(items: T[], now: Date = new Date()): T[] {
  const cutoff = now.getTime() - KEEP_DAYS * 86400_000;
  return items.filter(item => !(Date.parse(item.pubDate) < cutoff));
}

export function pruneOldItems(db: Database, maxAgeDays: number = KEEP_DAYS): number {
  // Items older than maxAgeDays that nobody has starred. Read-only state rows
  // reference these items (user_item_state.item_id → feed_items.id with
  // foreign_keys=ON), so they must go first or the delete fails.
  const doomed = `
    SELECT fi.id FROM feed_items fi
    LEFT JOIN user_item_state s ON s.item_id = fi.id AND s.starred = 1
    WHERE fi.pub_date < datetime('now', '-' || ? || ' days')
    AND s.id IS NULL
  `;
  const prune = db.transaction((days: number): number => {
    // Counted up front: inside a transaction bun:sqlite's `.changes` is a running total, not the last statement's.
    const n = (db.query(`SELECT COUNT(*) c FROM (${doomed})`).get(days) as { c: number }).c;
    if (n === 0) return 0;
    db.run(`DELETE FROM user_item_state WHERE item_id IN (${doomed})`, [days]);
    // Anything else the edition keeps about these posts goes too (edition/store.ts).
    forgetItems(db, doomed, [days]);
    db.run(`DELETE FROM feed_items WHERE id IN (${doomed})`, [days]);
    return n;
  });
  return prune(maxAgeDays);
}

/**
 * Feeds nobody follows any more go away with everything that points at them.
 * With foreign_keys=ON the dependents must go first: read/star state and
 * whatever the edition keeps reference the items, and the items reference
 * the feed. (An account deletion can orphan dozens of feeds at
 * once, items and all; before this the delete failed on the first of them.)
 */
export function pruneOrphanedFeeds(db: Database): number {
  const orphan = "SELECT id FROM feeds WHERE id NOT IN (SELECT DISTINCT feed_id FROM subscriptions)";
  const orphanItems = `SELECT id FROM feed_items WHERE feed_id IN (${orphan})`;
  return db.transaction((): number => {
    // Counted up front: inside a transaction bun:sqlite's `.changes` reports the running total, not the last statement.
    // IMMEDIATE: this reads before it writes (see upsertFeedItems).
    const n = (db.query(`SELECT COUNT(*) c FROM (${orphan})`).get() as { c: number }).c;
    if (n === 0) return 0;
    db.run(`DELETE FROM user_item_state WHERE item_id IN (${orphanItems})`);
    forgetItems(db, orphanItems);
    db.run(`DELETE FROM feed_items WHERE feed_id IN (${orphan})`);
    forgetFeeds(db, orphan);
    db.run(`DELETE FROM feeds WHERE id IN (${orphan})`);
    return n;
  }).immediate();
}

export function updateSubscriptionCategory(
  db: Database,
  userId: string,
  feedId: number,
  category: string
): void {
  db.run(
    "UPDATE subscriptions SET category = ? WHERE user_id = ? AND feed_id = ?",
    [category, userId, feedId]
  );
}

/** A feed row by exact URL, with its fetch state; null when no such feed. */
export function getFeedByUrl(db: Database, url: string): { id: number; title: string; fetchState: "live" | "stalled" | "disabled"; lastErrorKind: string | null } | null {
  return (db.query("SELECT id, title, fetch_state AS fetchState, last_error_kind AS lastErrorKind FROM feeds WHERE url = ?").get(url) as { id: number; title: string; fetchState: "live" | "stalled" | "disabled"; lastErrorKind: string | null } | null) ?? null;
}

export function getAllFeedUrls(db: Database): { id: number; url: string; etag: string | null; lastModified: string | null }[] {
  return db.query(`
    SELECT DISTINCT f.id, f.url, f.etag, f.last_modified as lastModified
    FROM feeds f
    JOIN subscriptions s ON s.feed_id = f.id
  `).all() as { id: number; url: string; etag: string | null; lastModified: string | null }[];
}

// ---- Saved quick filters (named "/" queries, on the Home strip and in Settings) ----

export type SavedKind = "filter" | "search";
export interface SavedFilter { id: number; name: string; query: string; kind: SavedKind; position: number }

/** Saves a search under a name (a new one goes last; saving over a name keeps its place). */
export function saveFilter(db: Database, userId: string, name: string, query: string, kind: SavedKind = "search"): number {
  db.run(
    `INSERT INTO saved_filters (user_id, name, query, kind, position)
     VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(position), 0) + 1 FROM saved_filters WHERE user_id = ?))
     ON CONFLICT(user_id, name) DO UPDATE SET query = excluded.query, kind = excluded.kind`,
    [userId, name.trim(), query.trim(), kind, userId],
  );
  const row = db.query("SELECT id FROM saved_filters WHERE user_id = ? AND name = ?").get(userId, name.trim()) as { id: number };
  return row.id;
}

export function listSavedFilters(db: Database, userId: string): SavedFilter[] {
  return db.query("SELECT id, name, query, kind, COALESCE(position, id) AS position FROM saved_filters WHERE user_id = ? ORDER BY COALESCE(position, id), id").all(userId) as SavedFilter[];
}

/** Move a saved item one place up (-1) or down (+1) in the reader's order; false at an end or when it is not theirs. */
export function moveSaved(db: Database, userId: string, id: number, delta: -1 | 1): boolean {
  return db.transaction((): boolean => {
    const list = listSavedFilters(db, userId);
    const i = list.findIndex(f => f.id === id);
    const j = i + delta;
    if (i === -1 || j < 0 || j >= list.length) return false;
    [list[i], list[j]] = [list[j]!, list[i]!];
    const set = db.prepare("UPDATE saved_filters SET position = ? WHERE id = ? AND user_id = ?");
    list.forEach((f, k) => set.run(k + 1, f.id, userId));   // renumbered whole, so gaps from deletions close up
    return true;
  }).immediate();
}

export function deleteSavedFilter(db: Database, userId: string, id: number): void {
  db.run("DELETE FROM saved_filters WHERE user_id = ? AND id = ?", [userId, id]);
}

// Unread counts per saved search, evaluated in memory against the unread list
// (the filter language is not expressible in SQL).
export function getSavedFilterCounts(db: Database, userId: string): { id: number; unreadCount: number }[] {
  const filters = listSavedFilters(db, userId);
  if (filters.length === 0) return [];
  const unread = getUserPostList(db, userId, { filter: "unread" });
  // A filter narrows the unread list in memory; a search asks the index and keeps the unread.
  return filters.map(f => ({ id: f.id, unreadCount: f.kind === "search" ? runSearch(db, userId, f.query, { fullText: true }).filter(p => !p.read).length : filterPosts(unread, f.query).length }));
}

/** One saved search's unread count (a session host computes these one per turn of the event loop). */
export function savedSearchUnread(db: Database, userId: string, f: SavedFilter): number {
  if (f.kind === "search") return runSearch(db, userId, f.query, { fullText: true }).filter(p => !p.read).length;
  return filterPosts(getUserPostList(db, userId, { filter: "unread" }), f.query).length;
}
