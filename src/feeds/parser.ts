import type { RawFeedItem } from "../db/queries";
import { cleanTitle } from "./clean-title";

export interface ParsedFeed {
  title: string;
  siteUrl: string | null;
  items: RawFeedItem[];
}

export function normalizeItem(item: any): RawFeedItem {
  const guid = item.guid || item.id || item.link || item.url || "";
  const link = item.link || item.url || item.guid || "";
  const content = item["content:encoded"] || item.content || item.description || item.summary || "";
  const summary = item.contentSnippet || item.summary || item.description || "";
  const pubDate = item.isoDate || item.pubDate || item.published || item.date || new Date().toISOString();
  const author = item.creator || item.author || item["dc:creator"] || "";
  const imageUrl = item.enclosure?.url || null;

  return {
    guid: String(guid),
    title: cleanTitle(String(item.title ?? "")) || "(untitled)",
    link: String(link),
    content: String(content),
    summary: String(summary),
    pubDate: String(pubDate),
    author: String(author),
    imageUrl,
  };
}
