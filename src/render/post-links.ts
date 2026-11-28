// What a post links to, off its own site: for a link blog, the thing the post
// is about. Pure text work on the post's Markdown, shared by every edition.
//
// The text is whatever a feed's author wrote, and this runs in a process many
// readers share, so it is one pass over the text with no backtracking: time
// grows with the length and nothing else.

export interface PostLink {
  url: string;
  host: string;
  /** The site and enough of the path to tell two links to one site apart. */
  label: string;
}
export interface PostLinks {
  /** Off-site pages worth reading, in the order the post mentions them. Nine at most. */
  links: PostLink[];
  /** Why there are none, when the post did link somewhere: only to video, or only to files. */
  skipped: "video" | "file" | null;
}

const MAX_LINKS = 9;
const MAX_TEXT = 50_000;       // a link post is short; nothing past this is looked at
const MAX_ADDRESS = 2_000;
const MAX_DEPTH = 32;
const MAX_CANDIDATES = 200;   // no real post has more links than this; a hostile one is not read further
const MAX_LABEL = 60;
const VIDEO_HOSTS = /(^|\.)(youtube\.com|youtube-nocookie\.com|youtu\.be|vimeo\.com|twitch\.tv|tiktok\.com)$/;
const FILE = /\.(pdf|jpe?g|png|gif|webp|avif|svg|mp3|mp4|mov|m4a|zip|epub)$/i;
const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");

/** A web address with no username or password in it. */
function web(raw: string): URL | null {
  try {
    const u = new URL(raw);
    return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password ? u : null;
  } catch { return null; }
}

/**
 * Not offered: a bare number address, the machine itself, a home-network name. The fetcher refuses these
 * anyway (and it is the one that decides); this only keeps them out of the reader's choices.
 */
function looksPublic(hostname: string): boolean {
  const h = hostname.toLowerCase();
  if (h.startsWith("[") || /^\d+(\.\d+){3}$/.test(h)) return false;                   // IPv6 and IPv4 literals
  return h.includes(".") && h !== "localhost" && !/\.(local|localhost|internal|lan|home)$/.test(h);
}

function labelFor(u: URL): string {
  const path = u.pathname.replace(/\/+$/, "");
  const text = bare(u.hostname) + path;
  return text.length > MAX_LABEL ? text.slice(0, MAX_LABEL - 1) + "…" : text;
}

/**
 * The address inside `(...)` starting at `from` (just past the opening
 * parenthesis): `<in angle brackets>`, or bare with balanced parentheses and
 * `\(` escapes, optionally followed by a title. Null if it never closes.
 */
function addressAt(text: string, from: number): string | null {
  let i = from;
  const end = Math.min(text.length, from + MAX_ADDRESS);
  while (i < end && (text[i] === " " || text[i] === "\n")) i++;
  let out = "";
  if (text[i] === "<") {
    const close = text.indexOf(">", i + 1);
    return close !== -1 && close < end ? text.slice(i + 1, close).replace(/ /g, "%20") : null;
  }
  let depth = 0;
  for (; i < end; i++) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < end) { out += text[++i]; continue; }
    if (ch === "(") { depth++; out += ch; continue; }
    if (ch === ")") { if (depth === 0) return out; depth--; out += ch; continue; }
    if (ch === " " || ch === "\n" || ch === "\t") return out;     // a title follows; the address is done
    out += ch;
  }
  return null;
}

export function postLinks(markdown: string, postLink: string | null): PostLinks {
  const text = markdown.length > MAX_TEXT ? markdown.slice(0, MAX_TEXT) : markdown;
  const own = postLink ? web(postLink) : null;
  const ownHost = own ? bare(own.hostname) : null;
  const links: PostLink[] = [];
  const seen = new Set<string>();
  let video = false, file = false;
  // Open square brackets not yet closed: true for an image's (`![`), whose address is a picture, not a page.
  const open: boolean[] = [];
  let candidates = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === "\\") { i++; continue; }
    if (ch === "[") { if (open.length < MAX_DEPTH) open.push(i > 0 && text[i - 1] === "!"); continue; }
    if (ch !== "]") continue;
    const image = open.pop();
    if (image === undefined || text[i + 1] !== "(") continue;
    if (++candidates > MAX_CANDIDATES) break;
    const raw = addressAt(text, i + 2);
    if (raw === null) continue;
    if (image) { file = true; continue; }
    const u = web(raw);
    if (!u) continue;
    const host = bare(u.hostname);
    if (host === ownHost || !looksPublic(u.hostname)) continue;
    if (VIDEO_HOSTS.test(host)) { video = true; continue; }
    if (FILE.test(u.pathname)) { file = true; continue; }
    const page = u.href.replace(/#.*$/, "");        // a #fragment is the same page
    if (seen.has(page)) continue;
    seen.add(page);
    if (links.length < MAX_LINKS) links.push({ url: u.href, host, label: labelFor(u) });
  }
  return { links, skipped: links.length > 0 ? null : video ? "video" : file ? "file" : null };
}

/** The first `count` words of a post as a reader would read them: no Markdown marks, no link addresses. */
export function openingWords(markdown: string, count: number): string {
  const head = markdown.slice(0, 4_000);
  const text = head.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[*_`]+/g, "").replace(/^[>#]+\s*/gm, "");
  return text.split(/\s+/).filter(Boolean).slice(0, count).join(" ");
}
