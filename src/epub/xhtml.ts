import { fromHtml } from "hast-util-from-html";
import { toHtml } from "hast-util-to-html";
import type { Root, Element, ElementContent } from "hast";

const STRIP_TAGS = new Set(["script", "style", "iframe", "noscript", "object", "embed", "form", "meta", "link", "base"]);
const UNSAFE_SCHEME = /^\s*(javascript|vbscript|data)\s*:/i;

export interface PreparedChapter {
  tree: Root;
  imageUrls: string[];
}

export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function prepareChapter(html: string, baseUrl: string): PreparedChapter {
  const tree = fromHtml(html, { fragment: true });
  const imageUrls: string[] = [];
  cleanNode(tree, baseUrl, imageUrls);
  return { tree, imageUrls };
}

function cleanNode(node: Root | Element, baseUrl: string, imageUrls: string[]): void {
  if (!("children" in node) || !node.children) return;
  node.children = node.children.filter(
    (c) => !(c.type === "element" && STRIP_TAGS.has(c.tagName))
  ) as ElementContent[];

  for (const child of node.children) {
    if (child.type !== "element") continue;
    const props = child.properties ?? (child.properties = {});
    // Feed HTML is untrusted and the html export opens in a browser: drop
    // event handlers and script-bearing URL schemes (data: allowed for img src).
    for (const name of Object.keys(props)) if (/^on/i.test(name)) delete props[name];
    for (const attr of ["src", "href"] as const) {
      const val = props[attr];
      if (typeof val !== "string") continue;
      if (UNSAFE_SCHEME.test(val) && !(attr === "src" && child.tagName === "img" && /^\s*data:image\//i.test(val))) { delete props[attr]; continue; }
      try { props[attr] = new URL(val, baseUrl).toString(); } catch { /* leave as-is */ }
    }
    if (child.tagName === "img" && typeof props.src === "string") {
      imageUrls.push(props.src);
    }
    cleanNode(child, baseUrl, imageUrls);
  }
}

function rewriteImages(node: Root | Element, srcMap: Map<string, string>): void {
  if (!("children" in node) || !node.children) return;
  const children = node.children as ElementContent[];
  node.children = children.map((c): ElementContent => {
    if (c.type === "element" && c.tagName === "img") {
      const src = typeof c.properties?.src === "string" ? c.properties.src : "";
      const mapped = srcMap.get(src);
      if (mapped) {
        c.properties!.src = mapped;
        return c;
      }
      const alt = typeof c.properties?.alt === "string" ? c.properties.alt : "";
      return { type: "text", value: alt ? `[${alt}]` : "" };
    }
    return c;
  }) as ElementContent[];
  for (const child of node.children) {
    if (child.type === "element") rewriteImages(child, srcMap);
  }
}

/** The cleaned chapter body as serialized HTML, images rewritten through srcMap (unmapped images become their alt text). */
export function renderChapterBody(chapter: PreparedChapter, srcMap: Map<string, string>): string {
  rewriteImages(chapter.tree, srcMap);
  // closeSelfClosing + numeric character references keep the output XML-parseable
  return toHtml(chapter.tree, {
    closeSelfClosing: true,
    tightSelfClosing: true,
    characterReferences: { useNamedReferences: false },
  });
}

export function renderChapterXhtml(
  chapter: PreparedChapter,
  title: string,
  subtitle: string,
  srcMap: Map<string, string>
): string {
  const body = renderChapterBody(chapter, srcMap);
  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml">
<head><title>${escapeXml(title)}</title></head>
<body>
<h1>${escapeXml(title)}</h1>
${subtitle ? `<p><em>${escapeXml(subtitle)}</em></p>` : ""}
${body}
</body>
</html>
`;
}
