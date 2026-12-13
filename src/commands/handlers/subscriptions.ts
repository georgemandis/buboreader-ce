import type { Database } from "bun:sqlite";
import * as q from "../../db/queries";
import { fetchFeed, discoverFeeds, type FetchResult } from "../../feeds/fetcher";
import { importOpml, importSummary, fetchOpml } from "../../feeds/import";
import { hasCredentials, authRefusal, NEEDS_PASSWORD } from "../../feeds/authenticated";
import { fetchableForUser } from "../../feeds/schedule";
import { feedRoom, limitsFor, LIMIT_MESSAGES } from "../../edition/limits";
import { afterUpdate, type CliOutput, type CommandContext } from "../../edition/commands";
import type { Invocation } from "../registry";

// add, remove, update and import: changing what the reader subscribes to, and fetching it.

export type CliContext = CommandContext & { /** Test seam: how `import` fetches the feeds it has just added. */ feedFetcher?: (url: string) => Promise<FetchResult> };

export async function runAdd({ db, userId, ctx, args, flags }: Invocation): Promise<string> {
  let url = args[0]!;
  if (hasCredentials(url)) return authRefusal(url);
  if (feedRoom(db, userId, ctx) === 0) return LIMIT_MESSAGES.feeds;
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    url = `https://${url}`;
  }

  const category = (flags["--category"] as string | undefined) ?? "uncategorized";

  // Try to fetch as a direct feed first
  let result = await fetchFeed(url);

  // If direct feed parsing failed, try to discover feeds from the page
  if (result.error || !result.feed) {
    if (result.status === 401) return NEEDS_PASSWORD;
    const discovered = (await discoverFeeds(url)).filter(d => !hasCredentials(d.url));
    if (discovered.length > 0) {
      const feedUrl = discovered[0].url;
      result = await fetchFeed(feedUrl);
      if (result.feed) {
        const feedId = q.addFeed(db, userId, feedUrl, result.feed.title, result.feed.siteUrl, category);
        q.upsertFeedItems(db, feedId, q.withinKeep(result.feed.items));
        q.updateFeedMeta(db, feedId, {
          lastFetched: new Date().toISOString(),
          lastError: null,
          etag: result.etag,
          lastModified: result.lastModified,
        });
        const discoveredNote = discovered.length > 1
          ? ` (discovered ${discovered.length} feeds, using first: ${feedUrl})`
          : ` (discovered feed: ${feedUrl})`;
        return `Added: ${result.feed.title} (${result.feed.items.length} items)${discoveredNote}`;
      }
    }
    if (result.error) return `Error fetching feed: ${result.error}`;
    return `No feed found at ${url}`;
  }

  const feedId = q.addFeed(db, userId, url, result.feed.title, result.feed.siteUrl, category);
  q.upsertFeedItems(db, feedId, q.withinKeep(result.feed.items));
  q.updateFeedMeta(db, feedId, {
    lastFetched: new Date().toISOString(),
    lastError: null,
    etag: result.etag,
    lastModified: result.lastModified,
  });

  return `Added: ${result.feed.title} (${result.feed.items.length} items)`;
}

export function runRemove({ db, userId, args }: Invocation): string {
  const url = args[0]!;
  q.removeFeed(db, userId, url);
  return `Removed: ${url}`;
}

export async function runUpdate({ db, userId, ctx }: Invocation): Promise<CliOutput> {
  if (!limitsFor(db, userId, ctx).updateNow) return { denied: LIMIT_MESSAGES.updateNow };
  const subs = q.getUserSubscriptions(db, userId);
  if (subs.length === 0) return "No feeds to update.";
  try { return await updateFeeds(db, userId); }
  finally { afterUpdate(db, userId, ctx); }
}

// Fetch health: only feeds that may be fetched right now (not disabled, not
// backing off after a 429, a stalled feed only when its probe is due), and
// every outcome through recordFetchOutcome.
async function updateFeeds(db: Database, userId: string): Promise<string> {
  const feeds = fetchableForUser(db, userId);
  if (feeds.length === 0) {
    const held = db.query(`SELECT COALESCE(SUM(f.fetch_state = 'disabled'), 0) d, COALESCE(SUM(f.fetch_state = 'stalled'), 0) s, COALESCE(SUM(f.backoff_until > ?), 0) b
                           FROM feeds f JOIN subscriptions sub ON sub.feed_id = f.id AND sub.user_id = ? AND sub.paused = 0`).get(new Date().toISOString(), userId) as { d: number; s: number; b: number };
    const parts = [held.d ? `${held.d} disabled` : "", held.s ? `${held.s} stalled` : "", held.b ? `${held.b} waiting after a 429` : ""].filter(Boolean);
    return `No feeds to update right now${parts.length ? `: ${parts.join(", ")}` : ""}.`;
  }

  let updated = 0;
  let errors = 0;
  let newItems = 0;

  const { fetchAllFeeds } = await import("../../feeds/fetcher");
  const { recordFetchOutcome } = await import("../../feeds/outcome");
  const results = await fetchAllFeeds(feeds, 5, (completed, total, url, error) => {
    process.stderr.write(`\r[${completed}/${total}] ${url.substring(0, 60)}${error ? " ERROR" : ""}    `);
  });

  for (const [feedId, result] of results) {
    let outcome;
    try { outcome = recordFetchOutcome(db, feedId, result, "cli"); }
    catch (e) { errors++; process.stderr.write(`\n${feeds.find(f => f.id === feedId)?.url ?? feedId}: could not save (${e instanceof Error ? e.message : String(e)})\n`); continue; }
    if (result.error) { errors++; continue; }
    if (result.notModified) continue;
    updated++;
    newItems += outcome.newItems;
  }

  // Prune old items
  const pruned = q.pruneOldItems(db);

  process.stderr.write("\n");
  return `Updated ${updated} feed${updated === 1 ? "" : "s"}, ${newItems} new item${newItems === 1 ? "" : "s"}, ${errors} error${errors === 1 ? "" : "s"}${pruned > 0 ? `, ${pruned} old items pruned` : ""}`;
}

// `import` reads OPML from stdin; `import <url>` fetches it from an address. Either way the new feeds are fetched at once (feeds/import.ts).
export async function runImport({ db, userId, args, stdin, ctx }: Invocation): Promise<string> {
  let xml = stdin;
  if (args[0]) {
    try { xml = await fetchOpml(args[0]); } catch (e) { return e instanceof Error ? e.message : String(e); }
  }
  if (!xml) return "No OPML data received. Pipe OPML to stdin, or give an address: import <url>";
  const progress = process.stderr.isTTY ? (done: number, total: number) => process.stderr.write(`\rFetching ${done}/${total}`) : undefined;
  const r = await importOpml(db, userId, xml, ctx, { onProgress: progress, fetcher: (ctx as CliContext).feedFetcher });
  if (progress && r.imported > 0) process.stderr.write("\n");
  return importSummary(r);
}
