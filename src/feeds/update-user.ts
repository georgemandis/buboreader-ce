import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { fetchableForUser } from "./schedule";
import { fetchAllFeeds } from "./fetcher";
import { recordFetchOutcome } from "./outcome";

// "Update feeds now": fetch one reader's feeds and save what came back.
//
// The fetches overlap and wait on the network. The saving does not: it is
// synchronous work (SQLite, HTML to markdown), and in a session host every
// other reader waits for it. So the loop hands the event loop back between
// feeds; one very large feed can still take a few hundred milliseconds, which
// the host's lag measure will show.

export interface UpdateProgress { done: number; total: number; failed: number; url: string | null; saving?: boolean }
export interface UpdateSummary { total: number; updated: number; newItems: number; failed: number; skipped: number }

const breathe = () => new Promise<void>(resolve => setTimeout(resolve, 0));

export async function updateUserFeeds(
  db: Database,
  userId: string,
  opts: { onProgress?: (p: UpdateProgress) => void; fetchAll?: typeof fetchAllFeeds } = {},
): Promise<UpdateSummary> {
  const { onProgress, fetchAll = fetchAllFeeds } = opts;
  // Fetch health: disabled feeds and hosts backing off after a 429 are left
  // alone (the reader can press r on a feed); every outcome goes through
  // recordFetchOutcome so the streak and the history stay right.
  const feeds = fetchableForUser(db, userId);
  const skipped = q.getUserSubscriptions(db, userId).filter(sub => !sub.paused).length - feeds.length;
  const summary: UpdateSummary = { total: feeds.length, updated: 0, newItems: 0, failed: 0, skipped: Math.max(0, skipped) };
  onProgress?.({ done: 0, total: feeds.length, failed: 0, url: null });
  if (feeds.length === 0) return summary;
  let failedSoFar = 0;
  const results = await fetchAll(feeds, 5, (done, total, url, error) => {
    if (error) failedSoFar++;
    onProgress?.({ done, total, failed: failedSoFar, url });
  });
  onProgress?.({ done: feeds.length, total: feeds.length, failed: failedSoFar, url: null, saving: true });
  for (const [feedId, result] of results) {
    // A write that still fails (another writer held the lock past every retry) costs this one feed's bookkeeping, not the session.
    try {
      const outcome = recordFetchOutcome(db, feedId, result, "update");
      if (!outcome.ok) summary.failed++;
      else if (outcome.newItems > 0) { summary.updated++; summary.newItems += outcome.newItems; }
    } catch (e) { summary.failed++; process.stderr.write(`update: feed ${feedId}: ${e instanceof Error ? e.message : String(e)}\n`); }
    await breathe();
  }
  return summary;
}
