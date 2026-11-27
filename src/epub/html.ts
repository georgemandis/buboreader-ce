import type { PostWithState } from "../types";
import { prepareChapter, renderChapterBody, escapeXml } from "./xhtml";
import { SERVICE } from "../edition/identity";

// Single-file HTML digest: the EPUB chapter cleaner (script/style/meta tags,
// event handlers and script URLs removed, relative URLs resolved) with remote
// images left in place, not fetched. A strict CSP is the second line of
// defence since this page is opened in a real browser.
export function buildHtml(posts: PostWithState[], opts: { title: string }): string {
  const sorted = [...posts].sort(
    (a, b) => (a.feedTitle || "").localeCompare(b.feedTitle || "") || (a.pubDate || "").localeCompare(b.pubDate || "")
  );
  const articles = sorted.map(post => {
    const chapter = prepareChapter(post.content || post.summary || "", post.link || SERVICE.fallbackBase);
    const srcMap = new Map(chapter.imageUrls.map(u => [u, u]));
    const body = renderChapterBody(chapter, srcMap);
    const subtitle = [post.feedTitle, post.pubDate?.slice(0, 10)].filter(Boolean).join(" · ");
    const link = post.link ? `<p><a href="${escapeXml(post.link)}">${escapeXml(post.link)}</a></p>` : "";
    return `<article>\n<h2>${escapeXml(post.title || "(untitled)")}</h2>\n${subtitle ? `<p><em>${escapeXml(subtitle)}</em></p>` : ""}\n${body}\n${link}\n</article>`;
  });
  return `<!doctype html>
<html lang="en">
<head>
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src * data:; style-src 'unsafe-inline'">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeXml(opts.title)}</title>
<style>body{max-width:40em;margin:2em auto;padding:0 1em;font:17px/1.5 Georgia,serif;color:#222}img{max-width:100%;height:auto}article{margin:3em 0;border-top:1px solid #ccc;padding-top:1.5em}h2{margin:0 0 .25em}pre{overflow-x:auto}</style>
</head>
<body>
<h1>${escapeXml(opts.title)}</h1>
${articles.join("\n")}
</body>
</html>
`;
}
