import { runtime } from "../runtime";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";

const turndown = new TurndownService({
  headingStyle: "atx",
  codeBlockStyle: "fenced",
  bulletListMarker: "-",
});

// GFM support (tables, strikethrough, task lists)
turndown.use(gfm);

// Remove script and style tags
turndown.remove(["script", "style", "noscript"]);

// A <figure> with an <img> and a <figcaption> becomes one image whose title
// is the caption, so the viewer can show it alongside the picture.
turndown.addRule("figure-with-caption", {
  filter: (node: any) => node.nodeName === "FIGURE" && !!node.querySelector?.("img"),
  replacement: (content: string, node: any) => {
    const img = node.querySelector("img");
    const src = img?.getAttribute("src") ?? "";
    if (!src) return content;
    const alt = (img.getAttribute("alt") ?? "").replace(/[\[\]]/g, "").trim();
    const caption = (img.getAttribute("title") || node.querySelector("figcaption")?.textContent || "").replace(/\s+/g, " ").replace(/"/g, "'").trim();
    return `\n\n![${alt}](${src}${caption ? ` "${caption}"` : ""})\n\n`;
  },
});

const htmlCache = new Map<string, string>();
const MAX_HTML_CACHE = 50;

export function htmlToMarkdown(html: string): string {
  if (!html) return "";

  const cached = htmlCache.get(html);
  if (cached !== undefined) return cached;

  let result: string;
  try {
    result = turndown.turndown(html).trim();
  } catch {
    result = html.replace(/<[^>]*>/g, "").trim();
  }

  if (htmlCache.size >= Math.max(MAX_HTML_CACHE, runtime.cacheSize)) {
    const firstKey = htmlCache.keys().next().value;
    if (firstKey !== undefined) htmlCache.delete(firstKey);
  }
  htmlCache.set(html, result);
  return result;
}
