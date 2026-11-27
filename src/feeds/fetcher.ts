import { looksLikeJson, parseJsonFeed } from "./json-feed";
import Parser from "rss-parser";
import { salvageTruncated } from "./salvage";
import type { ParsedFeed } from "./parser";
import { normalizeItem } from "./parser";
import { SERVICE } from "../edition/identity";
import { guardedFetch } from "../net/guarded-fetch";

const USER_AGENT = SERVICE.feedAgent;
const parser = new Parser();

export interface FetchOptions {
  etag?: string | null;
  lastModified?: string | null;
}

export interface FetchResult {
  feed: ParsedFeed | null;
  etag: string | null;
  lastModified: string | null;
  redirectedUrl: string | null;
  notModified: boolean;
  error: string | null;
  /** HTTP status when a response arrived; null when the request itself failed. */
  status: number | null;
  /** Parsed Retry-After on a 429 or 503, in seconds from now; null otherwise or when unusable. */
  retryAfterSeconds: number | null;
  /** True when the document was cut off and only its complete posts were kept (see salvage.ts). */
  partial?: boolean;
}

/** Retry-After as seconds from `now`: a non-negative integer, or an HTTP date in the future. Anything else is null. */
export function parseRetryAfter(value: string | null, now: Date = new Date()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) { const n = parseInt(v, 10); return n > 0 ? n : null; }
  const t = Date.parse(v);
  if (Number.isNaN(t)) return null;
  const secs = Math.round((t - now.getTime()) / 1000);
  return secs > 0 ? secs : null;
}

const failed = (error: string, status: number | null = null, retryAfterSeconds: number | null = null): FetchResult =>
  ({ feed: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error, status, retryAfterSeconds });

export async function fetchFeed(url: string, opts: FetchOptions = {}): Promise<FetchResult> {
  let status: number | null = null;
  try {
    const headers: Record<string, string> = {
      "User-Agent": USER_AGENT,
    };
    if (opts.etag) headers["If-None-Match"] = opts.etag;
    if (opts.lastModified) headers["If-Modified-Since"] = opts.lastModified;

    const response = await guardedFetch(url, {
      headers,
      signal: AbortSignal.timeout(10000),
    });

    status = response.status;
    if (response.status === 304) {
      return { feed: null, etag: opts.etag ?? null, lastModified: opts.lastModified ?? null, redirectedUrl: null, notModified: true, error: null, status, retryAfterSeconds: null };
    }

    if (!response.ok) {
      const retryAfter = response.status === 429 || response.status === 503 ? parseRetryAfter(response.headers.get("retry-after")) : null;
      return failed(`HTTP ${response.status}`, status, retryAfter);
    }

    const text = await response.text();
    // JSON Feed is the third format beside RSS and Atom (feeds/json-feed.ts).
    if (looksLikeJson(text)) {
      return {
        feed: parseJsonFeed(text, url),
        etag: response.headers.get("etag"), lastModified: response.headers.get("last-modified"),
        redirectedUrl: response.url !== url ? response.url : null,
        notModified: false, error: null, status, retryAfterSeconds: null,
      };
    }
    // A cut-off file is not well-formed, but its complete posts are still good:
    // one retry on the repaired document, and the parser's own error otherwise.
    let partial = false;
    let parsed: Awaited<ReturnType<typeof parser.parseString>>;
    try {
      parsed = await parser.parseString(text);
    } catch (err) {
      const repaired = salvageTruncated(text);
      if (!repaired) throw err;
      try { parsed = await parser.parseString(repaired); partial = true; } catch { throw err; }
    }

    const feed: ParsedFeed = {
      title: parsed.title || url,
      siteUrl: parsed.link || null,
      items: (parsed.items || []).map(normalizeItem),
    };

    const redirectedUrl = response.url !== url ? response.url : null;

    return {
      feed,
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
      redirectedUrl,
      notModified: false,
      error: null,
      status,
      retryAfterSeconds: null,
      ...(partial ? { partial: true } : {}),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return failed(message, status);
  }
}

export interface DiscoveredFeed {
  url: string;
  title: string;
  type: string;
}

export function discoverFeedsFromHTML(html: string, baseUrl: string): DiscoveredFeed[] {
  const feeds: DiscoveredFeed[] = [];
  const linkRegex = /<link[^>]*rel=["']alternate["'][^>]*>/gi;
  const matches = html.matchAll(linkRegex);

  for (const match of matches) {
    const tag = match[0];

    const hrefMatch = tag.match(/href=["']([^"']+)["']/i);
    if (!hrefMatch) continue;

    const typeMatch = tag.match(/type=["']([^"']+)["']/i);
    const type = typeMatch ? typeMatch[1] : "";

    if (!type.includes("rss") && !type.includes("atom") && !type.includes("feed+json")) {
      continue;
    }

    const titleMatch = tag.match(/title=["']([^"']+)["']/i);
    const title = titleMatch ? titleMatch[1] : "Feed";

    let url = hrefMatch[1];
    try {
      url = new URL(url, baseUrl).href;
    } catch {
      continue;
    }

    feeds.push({ url, title, type });
  }

  return feeds;
}

export async function discoverFeeds(pageUrl: string): Promise<DiscoveredFeed[]> {
  const response = await guardedFetch(pageUrl, {
    headers: { "User-Agent": USER_AGENT },
    signal: AbortSignal.timeout(10000),
  });

  if (!response.ok) return [];

  const html = await response.text();
  return discoverFeedsFromHTML(html, pageUrl);
}

export async function fetchAllFeeds(
  feeds: { id: number; url: string; etag: string | null; lastModified: string | null }[],
  concurrency: number = 5,
  onProgress?: (completed: number, total: number, feedUrl: string, error?: string) => void
): Promise<Map<number, FetchResult>> {
  const results = new Map<number, FetchResult>();
  let completed = 0;

  // Process in batches
  for (let i = 0; i < feeds.length; i += concurrency) {
    const batch = feeds.slice(i, i + concurrency);
    const batchResults = await Promise.all(
      batch.map(async (f) => {
        const result = await fetchFeed(f.url, { etag: f.etag, lastModified: f.lastModified });
        completed++;
        onProgress?.(completed, feeds.length, f.url, result.error ?? undefined);
        return { id: f.id, result };
      })
    );
    for (const { id, result } of batchResults) {
      results.set(id, result);
    }
  }

  return results;
}
