import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { importFeeds, importSummary, type ImportOptions, type ImportResult } from "../feeds/import";
import type { SessionContext } from "../edition/context";
import { importedStarsFeed, IMPORTED_STARS } from "./stars-place";

// Moving over from another reader: its subscriptions (with folders) and its
// starred posts, in one go. Each service is a ReaderSource (imports/*.ts); this
// is what they have in common. Nothing is ever written back to the service, and
// the credentials a source was made with are not seen here.

/** A feed the other reader follows. */
export interface ImportedFeed { url: string; title: string; siteUrl: string | null; category: string | null }

/** A post starred in the other reader. `id` is the service's own, for de-duplication within one import. */
export interface ImportedStar {
  id: string;
  url: string;
  title: string;
  publishedAt: string | null;
  /** The address of the feed it came from, when the service says. */
  feedUrl: string | null;
  content: string;
  author: string | null;
}

export interface ReaderSource {
  /** The service's name, for the summary. */
  name: string;
  subscriptions(): Promise<ImportedFeed[]>;
  /** At most `limit` starred posts, newest first. */
  starred(limit: number, onProgress?: (count: number) => void): Promise<ImportedStar[]>;
}

/** BazQux's guidance for one import; a reader with more is told the newest came across. */
export const STAR_LIMIT = 10_000;

export interface ReaderImportResult {
  source: string;
  feeds: ImportResult;
  stars: { total: number; inFeeds: number; inImportedStars: number; already: number; capped: boolean };
}

export interface ReaderImportOptions extends ImportOptions {
  starLimit?: number;
  onStage?: (stage: "feeds" | "stars", detail?: string) => void;
}

/** Bring another reader's feeds and stars into this reader's account. */
export async function importFromReader(db: Database, userId: string, source: ReaderSource, ctx: SessionContext, opts: ReaderImportOptions = {}): Promise<ReaderImportResult> {
  opts.onStage?.("feeds");
  const subs = await source.subscriptions();
  const feeds = await importFeeds(db, userId, subs.map(s => ({ url: s.url, title: s.title || s.url, siteUrl: s.siteUrl, category: s.category || "uncategorized" })), ctx, opts);

  opts.onStage?.("stars");
  const limit = opts.starLimit ?? STAR_LIMIT;
  // One more than the limit tells us whether there were more.
  const fetched = await source.starred(limit + 1, n => opts.onStage?.("stars", `${n}`));
  const stars = fetched.slice(0, limit);
  const result: ReaderImportResult = { source: source.name, feeds, stars: { total: stars.length, inFeeds: 0, inImportedStars: 0, already: 0, capped: fetched.length > limit } };

  // The feeds this reader follows now, by address (the import above included).
  const following = new Map(q.getUserSubscriptions(db, userId).map(s => [s.url, s.feedId]));
  const find = db.prepare("SELECT id FROM feed_items WHERE feed_id = ? AND (link = ? OR guid = ?) LIMIT 1");
  const starredAlready = db.prepare("SELECT 1 FROM user_item_state WHERE user_id = ? AND item_id = ? AND starred = 1");
  let place: number | null = null;
  db.transaction(() => {
    for (const s of stars) {
      const inFeed = s.feedUrl ? following.get(s.feedUrl) : undefined;
      const feedId = inFeed ?? (place ??= importedStarsFeed(db, userId));
      const key = s.url || `import:${source.name}:${s.id}`;
      let row = find.get(feedId, key, key) as { id: number } | null;
      if (!row) {
        q.upsertFeedItems(db, feedId, [{ guid: key, title: s.title, link: s.url, content: s.content, summary: "", pubDate: s.publishedAt ?? new Date().toISOString(), author: s.author ?? "", imageUrl: null }]);
        row = find.get(feedId, key, key) as { id: number } | null;
        if (!row) continue;
      } else if (starredAlready.get(userId, row.id)) {
        result.stars.already++;
        continue;
      }
      // Starred over there means seen: it never turns up here as new.
      q.setRead(db, userId, row.id, true);
      q.setStarred(db, userId, row.id, true);
      if (inFeed !== undefined) result.stars.inFeeds++; else result.stars.inImportedStars++;
    }
  })();
  return result;
}

const n = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

/** What an import from another reader says when it is done. */
export function readerImportSummary(r: ReaderImportResult): string {
  const f = r.feeds;
  const feeds = f.found === 0 ? "no feeds."
    : f.imported === 0 && f.skippedAtCap === 0 && f.locked.length === 0 ? (f.found === 1 ? "you already follow its one feed." : `you already follow all ${f.found.toLocaleString("en-US")} feeds.`)
    : importSummary(f).replace(/^Imported/, "imported");
  const lines = [`From ${r.source}: ${feeds}`];
  if (r.stars.total === 0) lines.push("No stars.");
  else {
    const parts = [];
    if (r.stars.inFeeds) parts.push(`${r.stars.inFeeds.toLocaleString("en-US")} in ${r.stars.inFeeds === 1 ? "its feed" : "their feeds"}`);
    if (r.stars.inImportedStars) parts.push(`${r.stars.inImportedStars.toLocaleString("en-US")} in ${IMPORTED_STARS}`);
    if (r.stars.already) parts.push(`${r.stars.already.toLocaleString("en-US")} already starred here`);
    lines.push(`${n(r.stars.total, "star")}${r.stars.capped ? ` (the first ${r.stars.total.toLocaleString("en-US")}; there were more)` : ""}: ${parts.join(", ")}.`);
  }
  return lines.join("\n");
}
