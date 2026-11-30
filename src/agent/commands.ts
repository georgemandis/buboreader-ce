import { encodePostId, decodePostId } from "./ids";
import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { getPostMarkdown } from "../render/post-cache";
import type { PostWithState } from "../types";
import type { Invocation } from "../commands/registry";
import { usageRefusal } from "../commands/parse";
import { limitsFor, LIMIT_MESSAGES } from "../edition/limits";

// The reading actions as commands, so a program (an agent, a script, cron)
// can do over SSH what a person does in the reader: see what is unread, read
// a post, mark it, star it. Plain text by default; `--json` for data. Ids are
// the tokens `posts` and `search` print. A post is only ever one from the
// caller's own subscriptions: an id from someone else's feed is "not in your
// feeds", the same answer as an id that does not exist.

/** A refusal: the binary prints it on stderr and exits 1, so a program can tell failure from output. */
export interface Refusal { denied: string }

const DEFAULT_LIMIT = 20, MAX_LIMIT = 200;
const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const day = (ts: string) => { const d = new Date(ts); return Number.isNaN(d.getTime()) ? ts.slice(0, 10) : d.toISOString().slice(0, 10); };
const iso = (ts: string) => { const d = new Date(ts); return Number.isNaN(d.getTime()) ? ts : d.toISOString(); };

/** A post as data. `id` is the account's opaque token for it (agent/ids.ts), never the database row id. */
export const postJson = (db: Database, userId: string, p: PostWithState) => ({ id: encodePostId(db, userId, p.id), title: p.title, feed: p.feedTitle, category: p.category || "uncategorized", published: iso(p.pubDate), link: p.link, read: !!p.read, starred: !!p.starred });

/** `posts`: unread posts by default, newest first. The words it takes are in commands/core.ts. */
export function runPosts({ db, userId, flags }: Invocation): string {
  const filter = flags["--starred"] ? "starred" : flags["--all"] ? "all" : "unread";
  const raw = flags["--feed"] as string | undefined;
  const feed = raw?.toLowerCase();
  const address = raw?.trim().includes("://") ? raw.trim() : null;
  const feedId = address ? q.getUserSubscriptions(db, userId).find(s => s.url === address)?.feedId : undefined;
  let posts = address && feedId === undefined ? [] : q.getUserPostList(db, userId, { filter, feedId });
  if (feed && !address) posts = posts.filter(p => (p.feedTitle ?? "").toLowerCase().includes(feed));
  const limit = Math.max(1, Math.min(MAX_LIMIT, parseInt((flags["--limit"] as string | undefined) ?? "", 10) || DEFAULT_LIMIT));
  const shown = posts.slice(0, limit);
  if (flags["--json"]) return JSON.stringify({ total: posts.length, shown: shown.length, posts: shown.map(p => postJson(db, userId, p)) }, null, 2);
  const what = filter === "unread" ? n(posts.length, "unread post") : filter === "starred" ? n(posts.length, "starred post") : n(posts.length, "post");
  const head = `${what}.${shown.length < posts.length ? ` Showing the newest ${shown.length}; --limit N shows more (up to ${MAX_LIMIT}).` : ""}`;
  if (shown.length === 0) return head;
  return `${head}\n\n${shown.map(p => `[${encodePostId(db, userId, p.id)}] ${p.title}\n  ${p.feedTitle} | ${day(p.pubDate)} | ${p.read ? "read" : "unread"}${p.starred ? " ★" : ""}\n  ${p.link}`).join("\n\n")}`;
}

/** `read <id>`: one post as Markdown. Looking does not mark it read; `--mark` does. */
export function runRead({ db, userId, args, flags }: Invocation): string | Refusal {
  const token = args[0]!;
  const id = decodePostId(db, userId, token);
  const post = id === null ? null : q.getUserPost(db, userId, id);
  if (!post || id === null) return notInYourFeeds(token);
  const markdown = getPostMarkdown(db, id).trim();
  if (flags["--mark"]) q.setRead(db, userId, id, true, { opened: true });
  if (flags["--json"]) return JSON.stringify({ ...postJson(db, userId, post), author: post.author || null, markdown }, null, 2);
  const byline = [post.feedTitle, post.author, day(post.pubDate), post.link].filter(Boolean).join(" · ");
  return `# ${post.title}\n\n${byline}\n\n${markdown}`;
}

function eachOwned(db: Database, userId: string, args: string[], act: (id: number) => void): { done: number; missing: string[] } {
  const missing: string[] = []; let done = 0;
  for (const raw of args) {
    const id = decodePostId(db, userId, raw);
    if (id !== null && q.getUserPost(db, userId, id)) { act(id); done++; }
    else missing.push(raw.replace(/[^\w-]/g, "").slice(0, 16));
  }
  return { done, missing };
}
const withMissing = (line: string, missing: string[]) => (missing.length ? `${line} Not in your feeds: ${missing.join(", ")}.` : line);

/** `mark <id> [<id> …] [--unread]`. */
export function runMark({ db, userId, args, flags }: Invocation): string {
  const unread = !!flags["--unread"];
  const r = eachOwned(db, userId, args, id => q.setRead(db, userId, id, !unread));
  return withMissing(`Marked ${r.done} ${unread ? "unread" : "read"}.`, r.missing);
}

/** `star <id> [<id> …] [--off]`. */
export function runStar({ db, userId, args, flags }: Invocation): string {
  const off = !!flags["--off"];
  const r = eachOwned(db, userId, args, id => q.setStarred(db, userId, id, !off));
  return withMissing(`${off ? "Unstarred" : "Starred"} ${r.done}.`, r.missing);
}

/** `search <query>`: the words are one query, with the same operators as the Search screen. */
export function runSearchCommand({ db, userId, ctx, args, flags, path, command }: Invocation): string | Refusal {
  const query = args.join(" ");
  if (!query) return usageRefusal(path, command);
  const fullText = limitsFor(db, userId, ctx).fullTextSearch;
  const { runSearch } = require("../search/run") as typeof import("../search/run");
  const results = runSearch(db, userId, query, { fullText });
  if (flags["--json"]) return JSON.stringify({ fullText, results: results.map(r => { const { category: _c, ...rest } = postJson(db, userId, r); return rest; }) }, null, 2);
  const body = results.length === 0 ? "No results found." : results.map(r =>
    `[${encodePostId(db, userId, r.id)}] ${r.title}\n  ${r.feedTitle} | ${r.pubDate}\n  ${r.link}`
  ).join("\n\n");
  return fullText ? body : `${LIMIT_MESSAGES.searchTitles}\n${body}`;
}

/** A post id that is not a post in the caller's own feeds, named back as typed (cleaned and cut short). */
export const notInYourFeeds = (token: string): Refusal => ({ denied: `No post ${token.replace(/[^\w-]/g, "").slice(0, 16)} in your feeds.` });

export function listJson(db: Database, userId: string): string {
  return JSON.stringify({ feeds: q.getUserSubscriptions(db, userId).map(s => ({ title: s.title || s.url, url: s.url, category: s.category || "uncategorized", state: (s as any).fetchState ?? "live", paused: !!(s as any).paused })) }, null, 2);
}

export function statsJson(db: Database, userId: string): string {
  const s = q.getUserStats(db, userId);
  return JSON.stringify({ feeds: s.feedCount, posts: s.postCount, unread: s.unreadCount, starred: s.starredCount }, null, 2);
}
