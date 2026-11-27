import { normalizeItem, type ParsedFeed } from "./parser";

// JSON Feed (https://jsonfeed.org, versions 1 and 1.1): the third feed format
// beside RSS and Atom. Mapped onto the same item shape the XML parser
// produces, so everything downstream is unaware of the difference.

/** True when the document is JSON rather than XML (after any byte-order mark and whitespace). */
export function looksLikeJson(text: string): boolean {
  return /^[﻿\s]*\{/.test(text);
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
// Plain text as simple HTML: blank lines separate paragraphs, single newlines are line breaks.
const textToHtml = (text: string) => text.trim().split(/\n{2,}/).map(p => `<p>${escapeHtml(p).replace(/\n/g, "<br>")}</p>`).join("");
const authorName = (o: any): string => (Array.isArray(o?.authors) && o.authors[0]?.name) || o?.author?.name || "";

export function parseJsonFeed(text: string, url: string): ParsedFeed {
  let doc: any;
  try { doc = JSON.parse(text.replace(/^﻿/, "")); } catch { throw new Error("not a JSON Feed (the document is not valid JSON)"); }
  if (!doc || typeof doc !== "object" || typeof doc.version !== "string" || !/jsonfeed\.org\/version\//.test(doc.version) || !Array.isArray(doc.items)) {
    throw new Error("not a JSON Feed (no jsonfeed.org version or no items)");
  }
  const feedAuthor = authorName(doc);
  return {
    title: typeof doc.title === "string" && doc.title.trim() ? doc.title : url,
    siteUrl: typeof doc.home_page_url === "string" ? doc.home_page_url : null,
    items: doc.items.filter((i: any) => i && typeof i === "object").map((i: any) => normalizeItem({
      guid: i.id != null ? String(i.id) : i.url ?? i.external_url ?? "",
      link: i.url ?? i.external_url ?? (typeof i.id === "string" && /^https?:\/\//.test(i.id) ? i.id : ""),
      title: i.title ?? "",
      content: typeof i.content_html === "string" ? i.content_html : typeof i.content_text === "string" ? textToHtml(i.content_text) : "",
      contentSnippet: typeof i.summary === "string" ? i.summary : typeof i.content_text === "string" ? i.content_text.slice(0, 300) : "",
      isoDate: i.date_published ?? i.date_modified,
      creator: authorName(i) || feedAuthor,
      enclosure: typeof i.image === "string" ? { url: i.image } : typeof i.banner_image === "string" ? { url: i.banner_image } : undefined,
    })),
  };
}
