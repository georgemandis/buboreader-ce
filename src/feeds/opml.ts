export interface OpmlFeed {
  url: string;
  title: string;
  siteUrl: string | null;
  category: string;
}

const ENTITIES: Record<string, string> = { quot: '"', apos: "'", gt: ">", lt: "<", amp: "&" };
function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, ref: string) => {
    if (ref[0] === "#") { const n = ref[1] === "x" || ref[1] === "X" ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10); return Number.isFinite(n) && n > 0 ? String.fromCodePoint(n) : whole; }
    return ENTITIES[ref.toLowerCase()] ?? whole;
  });
}

// Every <outline …>, <outline …/> and </outline>, wherever the line breaks fall. Attribute values may be in either kind of quote.
const OUTLINE_TAG = /<outline\b((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|<\/outline\s*>/gi;
const ATTRIBUTE = /([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/**
 * The feeds in an OPML document, each with the folder it sits in. Reads the
 * tags rather than the lines, so it does not matter how an exporter laid the
 * file out: one long line, wrapped attributes, single quotes, nested folders.
 */
export function parseOpml(xml: string): OpmlFeed[] {
  const feeds: OpmlFeed[] = [];
  const open: (string | null)[] = [];   // each open <outline>: its folder name, or null for a feed that was not self-closed
  const category = () => { for (let i = open.length - 1; i >= 0; i--) if (open[i] !== null) return open[i]!; return "uncategorized"; };
  for (const m of xml.replace(/<!--[\s\S]*?-->/g, "").matchAll(OUTLINE_TAG)) {
    if (m[0][1] === "/") { open.pop(); continue; }
    const attrs: Record<string, string> = {};
    for (const a of (m[1] ?? "").matchAll(ATTRIBUTE)) attrs[a[1]!.toLowerCase()] = unescapeXml(a[2] ?? a[3] ?? "");
    const selfClosed = m[2] === "/";
    const url = attrs["xmlurl"];
    if (url) {
      feeds.push({ url, title: attrs["text"] || attrs["title"] || url, siteUrl: attrs["htmlurl"] || null, category: category() });
      if (!selfClosed) open.push(null);
    } else if (!selfClosed) {
      open.push(attrs["text"] || attrs["title"] || "uncategorized");
    }
  }
  return feeds;
}

function escapeXml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function generateOpml(feeds: OpmlFeed[]): string {
  // Group by category
  const grouped = new Map<string, OpmlFeed[]>();
  for (const feed of feeds) {
    const cat = feed.category;
    if (!grouped.has(cat)) grouped.set(cat, []);
    grouped.get(cat)!.push(feed);
  }

  let body = "";

  // Uncategorized feeds at top level
  const uncategorized = grouped.get("uncategorized") || [];
  for (const f of uncategorized) {
    body += `    <outline text="${escapeXml(f.title)}" xmlUrl="${escapeXml(f.url)}"${f.siteUrl ? ` htmlUrl="${escapeXml(f.siteUrl)}"` : ""} />\n`;
  }

  // Categorized feeds nested
  for (const [category, catFeeds] of grouped) {
    if (category === "uncategorized") continue;
    body += `    <outline text="${escapeXml(category)}">\n`;
    for (const f of catFeeds) {
      body += `      <outline text="${escapeXml(f.title)}" xmlUrl="${escapeXml(f.url)}"${f.siteUrl ? ` htmlUrl="${escapeXml(f.siteUrl)}"` : ""} />\n`;
    }
    body += `    </outline>\n`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0">
  <head>
    <title>Bubo Reader Feeds</title>
  </head>
  <body>
${body}  </body>
</opml>`;
}
