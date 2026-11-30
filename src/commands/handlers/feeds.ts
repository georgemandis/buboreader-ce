import * as q from "../../db/queries";
import { listJson, statsJson } from "../../agent/commands";
import { generateOpml } from "../../feeds/opml";
import { isLocalFeed } from "../../imports/stars-place";
import type { Invocation } from "../registry";

// list, export and stats: the reader's feeds and numbers, read straight from the database.

export function runList({ db, userId, flags }: Invocation): string {
  if (flags["--json"]) return listJson(db, userId);
  const subs = q.getUserSubscriptions(db, userId);
  if (subs.length === 0) return "No feeds subscribed.";

  const lines: string[] = [];
  let currentCat = "";
  for (const s of subs) {
    if (s.category !== currentCat) {
      currentCat = s.category;
      if (currentCat !== "uncategorized") {
        lines.push(`\n[${currentCat}]`);
      }
    }
    const error = s.lastError ? " (error)" : "";
    lines.push(`  ${s.title || s.url}${error}`);
    lines.push(`    ${s.url}`);
  }
  return lines.join("\n");
}

export function runExport({ db, userId }: Invocation): string {
  const subs = q.getUserSubscriptions(db, userId).filter(s => !isLocalFeed(s.url));   // Imported stars is this reader's own, not a feed
  return generateOpml(subs.map(s => ({
    url: s.url,
    title: s.title || s.url,
    siteUrl: s.siteUrl,
    category: s.category,
  })));
}

export function runStats({ db, userId, flags }: Invocation): string {
  if (flags["--json"]) return statsJson(db, userId);
  const stats = q.getUserStats(db, userId);
  return [
    `Feeds: ${stats.feedCount}`,
    `Posts: ${stats.postCount}`,
    `Unread: ${stats.unreadCount}`,
    `Starred: ${stats.starredCount}`,
  ].join("\n");
}
