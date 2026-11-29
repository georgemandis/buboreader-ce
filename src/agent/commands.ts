import { encodePostId, decodePostId } from "./ids";
import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { getPostMarkdown } from "../render/post-cache";
import type { PostWithState } from "../types";

// The reading actions as commands, so a program (an agent, a script, cron)
// can do over SSH what a person does in the reader: see what is unread, read
// a post, mark it, star it. Plain text by default; `--json` for data. Ids are
// the numbers `posts` and `search` print. A post is only ever one from the
// caller's own subscriptions: an id from someone else's feed is "not in your
// feeds", the same answer as an id that does not exist.

/** A refusal: the binary prints it on stderr and exits 1, so a program can tell failure from output. */
export interface Refusal { denied: string }

const DEFAULT_LIMIT = 20, MAX_LIMIT = 200;
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const day = (ts: string) => { const d = new Date(ts); return Number.isNaN(d.getTime()) ? ts.slice(0, 10) : d.toISOString().slice(0, 10); };
const iso = (ts: string) => { const d = new Date(ts); return Number.isNaN(d.getTime()) ? ts : d.toISOString(); };
const flagValue = (args: string[], name: string) => { const i = args.indexOf(name); return i !== -1 ? args[i + 1] : undefined; };

/** A post as data. `id` is the account's opaque token for it (agent/ids.ts), never the database row id. */
export const postJson = (db: Database, userId: string, p: PostWithState) => ({ id: encodePostId(db, userId, p.id), title: p.title, feed: p.feedTitle, category: p.category || "uncategorized", published: iso(p.pubDate), link: p.link, read: !!p.read, starred: !!p.starred });

/** `posts [--all|--starred] [--feed <address or name>] [--limit N] [--json]`: unread posts by default, newest first. */
export function cmdPosts(db: Database, userId: string, args: string[]): string {
  const filter = args.includes("--starred") ? "starred" : args.includes("--all") ? "all" : "unread";
  const raw = flagValue(args, "--feed");
  const feed = raw?.toLowerCase();
  const address = raw?.trim().includes("://") ? raw.trim() : null;
  const feedId = address ? q.getUserSubscriptions(db, userId).find(s => s.url === address)?.feedId : undefined;
  let posts = address && feedId === undefined ? [] : q.getUserPostList(db, userId, { filter, feedId });
  if (feed && !address) posts = posts.filter(p => (p.feedTitle ?? "").toLowerCase().includes(feed));
  const limit = Math.max(1, Math.min(MAX_LIMIT, parseInt(flagValue(args, "--limit") ?? "", 10) || DEFAULT_LIMIT));
  const shown = posts.slice(0, limit);
  if (args.includes("--json")) return JSON.stringify({ total: posts.length, shown: shown.length, posts: shown.map(p => postJson(db, userId, p)) }, null, 2);
  const what = filter === "unread" ? n(posts.length, "unread post") : filter === "starred" ? n(posts.length, "starred post") : n(posts.length, "post");
  const head = `${what}.${shown.length < posts.length ? ` Showing the newest ${shown.length}; --limit N shows more (up to ${MAX_LIMIT}).` : ""}`;
  if (shown.length === 0) return head;
  return `${head}\n\n${shown.map(p => `[${encodePostId(db, userId, p.id)}] ${p.title}\n  ${p.feedTitle} | ${day(p.pubDate)} | ${p.read ? "read" : "unread"}${p.starred ? " ★" : ""}\n  ${p.link}`).join("\n\n")}`;
}

const READ_USAGE = "Usage: read <id> [--mark] [--json]   (ids come from posts and search)";

/** `read <id> [--mark] [--json]`: one post as Markdown. Looking does not mark it read; `--mark` does. */
export function cmdRead(db: Database, userId: string, args: string[]): string | Refusal {
  const token = args.find(a => !a.startsWith("--"));
  if (!token) return { denied: READ_USAGE };
  const id = decodePostId(db, userId, token);
  const post = id === null ? null : q.getUserPost(db, userId, id);
  if (!post || id === null) return { denied: `No post ${token.replace(/[^\w-]/g, "").slice(0, 16)} in your feeds.` };
  const markdown = getPostMarkdown(db, id).trim();
  if (args.includes("--mark")) q.setRead(db, userId, id, true, { opened: true });
  if (args.includes("--json")) return JSON.stringify({ ...postJson(db, userId, post), author: post.author || null, markdown }, null, 2);
  const byline = [post.feedTitle, post.author, day(post.pubDate), post.link].filter(Boolean).join(" · ");
  return `# ${post.title}\n\n${byline}\n\n${markdown}`;
}

function eachOwned(db: Database, userId: string, args: string[], act: (id: number) => void): { done: number; missing: string[] } {
  const missing: string[] = []; let done = 0;
  for (const raw of args.filter(a => !a.startsWith("--"))) {
    const id = decodePostId(db, userId, raw);
    if (id !== null && q.getUserPost(db, userId, id)) { act(id); done++; }
    else missing.push(raw.replace(/[^\w-]/g, "").slice(0, 16));
  }
  return { done, missing };
}
const withMissing = (line: string, missing: string[]) => (missing.length ? `${line} Not in your feeds: ${missing.join(", ")}.` : line);

/** `mark <id> [<id> …] [--unread]`. */
export function cmdMark(db: Database, userId: string, args: string[]): string | Refusal {
  if (!args.some(a => !a.startsWith("--"))) return { denied: "Usage: mark <id> [<id> …] [--unread]" };
  const unread = args.includes("--unread");
  const r = eachOwned(db, userId, args, id => q.setRead(db, userId, id, !unread));
  return withMissing(`Marked ${r.done} ${unread ? "unread" : "read"}.`, r.missing);
}

/** `star <id> [<id> …] [--off]`. */
export function cmdStar(db: Database, userId: string, args: string[]): string | Refusal {
  if (!args.some(a => !a.startsWith("--"))) return { denied: "Usage: star <id> [<id> …] [--off]" };
  const off = args.includes("--off");
  const r = eachOwned(db, userId, args, id => q.setStarred(db, userId, id, !off));
  return withMissing(`${off ? "Unstarred" : "Starred"} ${r.done}.`, r.missing);
}

export function listJson(db: Database, userId: string): string {
  return JSON.stringify({ feeds: q.getUserSubscriptions(db, userId).map(s => ({ title: s.title || s.url, url: s.url, category: s.category || "uncategorized", state: (s as any).fetchState ?? "live", paused: !!(s as any).paused })) }, null, 2);
}

export function statsJson(db: Database, userId: string): string {
  const s = q.getUserStats(db, userId);
  return JSON.stringify({ feeds: s.feedCount, posts: s.postCount, unread: s.unreadCount, starred: s.starredCount }, null, 2);
}
