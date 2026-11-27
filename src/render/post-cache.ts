import { runtime } from "../runtime";
import { Database } from "bun:sqlite";
import { htmlToMarkdown } from "./html-to-md";

// Post content is immutable per id (upsertFeedItems is INSERT OR IGNORE),
// so this cache never needs invalidation. Stable string references keep
// downstream useMemo/render caches hot.
const cache = new Map<number, string>();
const MAX_CACHE_SIZE = 50;

export function getPostMarkdown(db: Database, postId: number): string {
  const cached = cache.get(postId);
  if (cached !== undefined) return cached;

  const row = db.query(
    "SELECT content, summary, content_md as contentMd FROM feed_items WHERE id = ?"
  ).get(postId) as { content: string; summary: string; contentMd: string | null } | null;

  let md: string;
  if (row?.contentMd != null) {
    md = row.contentMd;
  } else {
    md = htmlToMarkdown(row?.content || row?.summary || "");
    if (row) db.run("UPDATE feed_items SET content_md = ? WHERE id = ?", [md, postId]);
  }

  if (cache.size >= Math.max(MAX_CACHE_SIZE, runtime.cacheSize)) {
    const firstKey = cache.keys().next().value;
    if (firstKey !== undefined) cache.delete(firstKey);
  }
  cache.set(postId, md);
  return md;
}

export function isPostCached(postId: number): boolean {
  return cache.has(postId);
}

export function clearPostCache(): void {
  cache.clear();
}
