import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { parseOpml, type OpmlFeed } from "./opml";
import { fetchFeed, type FetchResult } from "./fetcher";
import { recordFetchOutcome } from "./outcome";
import { hasCredentials, maskCredentials, authRefusal, AUTH_UNSUPPORTED } from "./authenticated";
import { feedRoom, importSkippedNote } from "../edition/limits";
import type { SessionContext } from "../edition/context";
import { SERVICE } from "../edition/identity";
import { guardedFetch, NotPublicError } from "../net/guarded-fetch";

// Bringing feeds in from another reader. The OPML comes from stdin, a URL, or
// the reader's Add field; whichever way, the new feeds are fetched straight
// away so the first screen after an import has posts on it. The fetch has a
// time budget: an import of hundreds of feeds answers in about a minute, and
// what is left is picked up by the next scheduled run.

export interface ImportResult {
  /** Feeds found in the document (0: not an OPML list). */
  found: number;
  imported: number;
  fetched: number;
  failed: number;
  /** Imported but not fetched before the time budget ran out. */
  pending: number;
  newPosts: number;
  skippedAtCap: number;
  /** URLs left out because they carry credentials, already masked. */
  locked: string[];
}

export interface ImportOptions {
  budgetMs?: number;
  concurrency?: number;
  fetcher?: (url: string) => Promise<FetchResult>;
  onProgress?: (done: number, total: number) => void;
}

export async function importOpml(db: Database, userId: string, xml: string, ctx: SessionContext, opts: ImportOptions = {}): Promise<ImportResult> {
  return importFeeds(db, userId, parseOpml(xml), ctx, opts);
}

/** Feeds from anywhere (an OPML file, another reader's subscription list): add the new ones and fetch them. */
export async function importFeeds(db: Database, userId: string, feeds: OpmlFeed[], ctx: SessionContext, opts: ImportOptions = {}): Promise<ImportResult> {
  const result: ImportResult = { found: feeds.length, imported: 0, fetched: 0, failed: 0, pending: 0, newPosts: 0, skippedAtCap: 0, locked: [] };
  if (feeds.length === 0) return result;
  // Password-protected feeds are left out and listed; everything else is imported as usual.
  result.locked = [...new Set(feeds.filter(f => hasCredentials(f.url)).map(f => maskCredentials(f.url)))];
  // Only genuinely new feeds count: drop entries already followed and duplicates inside the file, then (free tier) add up to the cap.
  const have = new Set(q.getUserSubscriptions(db, userId).map(s => s.url));
  const seen = new Set<string>();
  const fresh = feeds.filter(f => !hasCredentials(f.url) && !have.has(f.url) && !seen.has(f.url) && seen.add(f.url) !== null);
  const room = feedRoom(db, userId, ctx);
  const take = room === null ? fresh : fresh.slice(0, room);
  result.skippedAtCap = fresh.length - take.length;
  const added = take.map(f => ({ id: q.addFeed(db, userId, f.url, f.title, f.siteUrl, f.category), url: f.url }));
  result.imported = added.length;

  // Fetch what was just added, a few at a time, until done or out of time.
  const fetcher = opts.fetcher ?? ((url: string) => fetchFeed(url));
  const deadline = Date.now() + (opts.budgetMs ?? 60_000);
  let next = 0, done = 0;
  const worker = async () => {
    while (next < added.length && Date.now() < deadline) {
      const feed = added[next++]!;
      let r: FetchResult;
      try { r = await fetcher(feed.url); }
      catch (e) { r = { feed: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: e instanceof Error ? e.message : String(e), status: null, retryAfterSeconds: null }; }
      try {
        const outcome = recordFetchOutcome(db, feed.id, r, "add");
        if (outcome.ok) { result.fetched++; result.newPosts += outcome.newItems; } else result.failed++;
      } catch { result.failed++; }
      opts.onProgress?.(++done, added.length);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency ?? 5, added.length)) }, worker));
  result.pending = added.length - result.fetched - result.failed;
  return result;
}

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** What an import says when it is done. */
export function importSummary(r: ImportResult): string {
  if (r.found === 0) return "No feeds found in OPML.";
  const tried = r.fetched + r.failed + r.pending;
  let line = `Imported ${n(r.imported, "feed")}.`;
  if (r.imported === 0 && r.skippedAtCap === 0 && r.locked.length === 0) return `${line} You already follow everything in that file.`;
  if (tried > 0) {
    line += ` Fetched ${r.fetched === tried ? r.fetched : `${r.fetched} of ${tried}`}: ${n(r.newPosts, "new post")}.`;
    if (r.failed > 0) line += ` ${r.failed} could not be fetched just now; the next scheduled run tries again.`;
    if (r.pending > 0) line += ` ${r.pending} still to fetch; the next scheduled run picks them up.`;
  }
  if (r.skippedAtCap > 0) line += importSkippedNote(r.skippedAtCap);
  if (r.locked.length > 0) line += `\nNot imported (${r.locked.length}): ${AUTH_UNSUPPORTED}\n${r.locked.map(u => `  ${u}`).join("\n")}`;
  return line;
}

const MAX_OPML_BYTES = 5 * 1024 * 1024;

/** Fetches an OPML document from a URL. Throws with a line fit to show the reader. */
export async function fetchOpml(url: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (hasCredentials(url)) throw new Error(authRefusal(url));
  if (!/^https?:\/\//i.test(url)) throw new Error("An OPML address starts with http:// or https://.");
  let res: Response;
  try { res = await guardedFetch(url, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": SERVICE.fetchAgent } }, { fetchImpl }); }
  catch (e) {
    if (e instanceof NotPublicError) throw new Error(e.message);
    throw new Error(`Could not reach that address (${e instanceof Error ? e.message.split("\n")[0] : String(e)}).`);
  }
  if (!res.ok) throw new Error(`Could not fetch that address (HTTP ${res.status}).`);
  if (Number(res.headers.get("content-length") ?? 0) > MAX_OPML_BYTES) throw new Error("That file is too large to be an OPML export.");
  const text = await res.text();
  if (text.length > MAX_OPML_BYTES) throw new Error("That file is too large to be an OPML export.");
  if (!/<opml[\s>]/i.test(text.slice(0, 4096))) throw new Error("That address did not return an OPML file.");
  return text;
}

/** True when a fetched document is an OPML list (the reader's Add field accepts an OPML address too). */
export const looksLikeOpml = (text: string): boolean => /<opml[\s>]/i.test(text.slice(0, 4096));
