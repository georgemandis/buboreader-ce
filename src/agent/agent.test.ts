// Bubo as something a program can drive: every reading action as a command
// over SSH, with JSON for those that ask, and a guide the service prints
// about itself.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { runCli, isDenied } from "../cli";
import { clearPostCache } from "../render/post-cache";
import { agentGuide } from "./guide";
import { LOCAL_CONTEXT } from "../edition/context";
import { commandTree } from "../commands/registry";
import { remoteCommand } from "../edition/identity";
import { encodePostId } from "./ids";

let db: Database; let ids: number[];
// What the command line shows for the i-th post: an opaque token, never the row id.
const tok = (i: number) => encodePostId(db, "u", ids[i]!);
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u"); q.ensureUser(db, "other");
  const k = q.addFeed(db, "u", "https://kottke.org/feed", "kottke.org", "https://kottke.org", "culture");
  const d = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", null);
  const item = (g: string, title: string, days: number, html = "<p>Hello <b>world</b>.</p><p>Second paragraph.</p>") => ({ guid: g, title, link: `https://x.example/${g}`, content: html, summary: "", pubDate: new Date(Date.UTC(2026, 10, 20 - days)).toISOString(), author: "Ann", imageUrl: null });
  q.upsertFeedItems(db, k, [item("k1", "Newest from kottke", 0), item("k2", "Older from kottke", 3)]);
  q.upsertFeedItems(db, d, [item("d1", "Middle from DF", 1), item("d2", "Oldest from DF", 5)]);
  const o = q.addFeed(db, "other", "https://private.example/feed", "Someone else's", null);
  q.upsertFeedItems(db, o, [item("o1", "Not yours", 0)]);
  const id = (g: string) => (db.query("SELECT id FROM feed_items WHERE guid = ?").get(g) as { id: number }).id;
  ids = ["k1", "d1", "k2", "d2", "o1"].map(id);    // newest first, then the stranger's
  q.setRead(db, "u", ids[3]!, true); q.setStarred(db, "u", ids[2]!, true);
});
afterEach(() => closeDatabase(db));
// A refusal comes back as { denied }: the binary prints it on stderr and exits 1. Here both read as their text.
const run = async (...args: string[]) => { const r = await runCli(db, "u", args); return typeof r === "string" ? r : r.denied; };

test("posts lists unread posts newest first, each with the id the other commands take", async () => {
  const out = await run("posts");
  expect(out.split("\n")[0]).toBe("3 unread posts.");
  expect(out).toContain(`[${tok(0)}] Newest from kottke\n  kottke.org | 2026-11-20 | unread\n  https://x.example/k1`);
  expect(out).toContain(`[${tok(2)}] Older from kottke\n  kottke.org | 2026-11-17 | unread ★`);
  expect(out.indexOf("Newest from kottke")).toBeLessThan(out.indexOf("Middle from DF"));
  expect(out).not.toContain("Oldest from DF"); expect(out).not.toContain("Not yours");
});

test("posts takes --all, --starred, --feed and --limit, and says when there is more", async () => {
  expect((await run("posts", "--all")).split("\n")[0]).toBe("4 posts.");
  expect(await run("posts", "--all")).toContain("| read\n");
  expect((await run("posts", "--starred")).split("\n")[0]).toBe("1 starred post.");
  const kottke = await run("posts", "--feed", "KOTTKE");
  expect(kottke.split("\n")[0]).toBe("2 unread posts."); expect(kottke).not.toContain("Middle from DF");
  const limited = await run("posts", "--limit", "1");
  expect(limited.split("\n")[0]).toBe("3 unread posts. Showing the newest 1; --limit N shows more (up to 200).");
  expect(limited).not.toContain("Middle from DF");
  expect(await run("posts", "--feed", "nothing-like-this")).toBe("0 unread posts.");
  expect((await run("posts", "--limit", "lots")).split("\n")[0]).toBe("3 unread posts.");             // not a number: the default
  expect((await run("posts", "--limit=1")).split("\n")[0]).toBe("3 unread posts. Showing the newest 1; --limit N shows more (up to 200).");
});

const POSTS_USAGE = "Usage: posts [--all] [--starred] [--feed <address or name>] [--limit <N>] [--json]";
test("posts refuses a flag with no value and a flag it does not have", async () => {
  expect(await runCli(db, "u", ["posts", "--limit"])).toEqual({ denied: `--limit needs a value\n${POSTS_USAGE}` });
  expect(await runCli(db, "u", ["posts", "--feed"])).toEqual({ denied: `--feed needs a value\n${POSTS_USAGE}` });
  expect(await runCli(db, "u", ["posts", "--unread"])).toEqual({ denied: `Unknown flag: --unread\n${POSTS_USAGE}` });
  expect(await runCli(db, "u", ["posts", "kottke"])).toEqual({ denied: `Unexpected: kottke\n${POSTS_USAGE}` });
});

test("search needs a query; words after -- are the query even when they look like flags", async () => {
  expect(await runCli(db, "u", ["search"])).toEqual({ denied: "Usage: search <query>… [--json]" });
  expect(await runCli(db, "u", ["search", "--json"])).toEqual({ denied: "Usage: search <query>… [--json]" });
  expect(await runCli(db, "u", ["search", "kottke", "--weird"])).toEqual({ denied: "Unknown flag: --weird\nUsage: search <query>… [--json]" });
  const k = (db.query("SELECT id FROM feeds WHERE url = ?").get("https://kottke.org/feed") as { id: number }).id;
  q.upsertFeedItems(db, k, [{ guid: "w1", title: "The --weird flag, explained", link: "https://x.example/w1", content: "<p>Flags.</p>", summary: "", pubDate: new Date(Date.UTC(2026, 10, 19)).toISOString(), author: "Ann", imageUrl: null }]);
  expect(await run("search", "weird")).toContain("The --weird flag, explained");
  // The query reached search as --weird itself: a leading minus is search's "not", so the one post that says weird is the one left out.
  const notWeird = await run("search", "--", "--weird");
  expect(notWeird).toContain("Newest from kottke"); expect(notWeird).not.toContain("weird flag");
  const plain = await runCli(db, "u", ["search", "--", "--json"]);
  expect(typeof plain).toBe("string"); expect(String(plain)).not.toStartWith("{");          // searched for, not taken as --json
  expect(await run("search", "Newest", "kottke")).toContain("Newest from kottke");            // many words are one query
});

test("epub and html --post take the id posts prints, and only for your own posts", async () => {
  const { unzipSync, strFromU8 } = await import("fflate");
  const shown = /\[([a-z2-7]{8})\] Middle from DF/.exec(await run("posts"))![1]!;
  const book = unzipSync(await runCli(db, "u", ["epub", "--post", shown]) as Uint8Array);
  expect(strFromU8(book["OEBPS/chapter-1.xhtml"]!)).toContain("Middle from DF");
  expect(book["OEBPS/chapter-2.xhtml"]).toBeUndefined();
  const page = await runCli(db, "u", ["html", `--post=${shown}`]) as string;
  expect(page).toContain("Middle from DF"); expect(page).not.toContain("Newest from kottke");
  const usage = "Usage: epub [--today] [--since <YYYY-MM-DD>] [--feed <address or name>] [--starred] [--unread] [--post <id>]";
  expect(await runCli(db, "u", ["epub", "--post", "12"])).toEqual({ denied: `--post needs a post id from posts or search\n${usage}` });
  expect(await runCli(db, "u", ["epub", "--post", String(ids[1])])).toEqual({ denied: `--post needs a post id from posts or search\n${usage}` });
  expect(await runCli(db, "u", ["html", "--post", tok(4)])).toEqual({ denied: `No post ${tok(4)} in your feeds.` });   // the stranger's post
});

test("posts --feed with an address matches that feed exactly, a word still matches titles", async () => {
  const g = q.addFeed(db, "u", "https://example.com/daring.xml", "Daring Greatly", null);
  q.upsertFeedItems(db, g, [{ guid: "g1", title: "Brave", link: "https://x.example/g1", content: "<p>x</p>", summary: "", pubDate: new Date(Date.UTC(2026, 10, 20)).toISOString(), author: "Ann", imageUrl: null }]);
  const feeds = async (...a: string[]) => JSON.parse(await run("posts", "--all", "--json", ...a)).posts.map((p: any) => p.feed);
  expect(await feeds("--feed", "https://df.example/feed")).toEqual(["Daring Fireball", "Daring Fireball"]);
  expect(await feeds("--feed", " https://example.com/daring.xml ")).toEqual(["Daring Greatly"]);
  expect(JSON.parse(await run("posts", "--all", "--json", "--feed", "daring")).total).toBe(3);
  expect(JSON.parse(await run("posts", "--all", "--json", "--feed", "https://nope.example/feed")).total).toBe(0);
  expect(JSON.parse(await run("posts", "--all", "--json", "--feed", "https://private.example/feed")).total).toBe(0);
});

test("posts --json is the same list as data", async () => {
  const j = JSON.parse(await run("posts", "--json", "--limit", "2"));
  expect(j).toEqual({ total: 3, shown: 2, posts: [
    { id: tok(0), title: "Newest from kottke", feed: "kottke.org", category: "culture", published: "2026-11-20T00:00:00.000Z", link: "https://x.example/k1", read: false, starred: false },
    { id: tok(1), title: "Middle from DF", feed: "Daring Fireball", category: "uncategorized", published: "2026-11-19T00:00:00.000Z", link: "https://x.example/d1", read: false, starred: false },
  ] });
});

test("read prints one post as Markdown and leaves it unread; --mark marks it; --json is the same as data", async () => {
  const out = await run("read", tok(0));
  expect(out.split("\n").slice(0, 3)).toEqual(["# Newest from kottke", "", "kottke.org · Ann · 2026-11-20 · https://x.example/k1"]);
  expect(out).toContain("Hello **world**."); expect(out).toContain("Second paragraph.");
  expect((await run("posts")).split("\n")[0]).toBe("3 unread posts.");                 // looking is not reading
  await run("read", tok(0), "--mark");
  expect((await run("posts")).split("\n")[0]).toBe("2 unread posts.");
  const j = JSON.parse(await run("read", tok(1), "--json"));
  expect(j).toMatchObject({ id: tok(1), title: "Middle from DF", feed: "Daring Fireball", author: "Ann", link: "https://x.example/d1", read: false, starred: false });
  expect(j.markdown).toContain("Hello **world**.");
});

test("read refuses an id that is not a post in your own feeds, without saying whether it exists", async () => {
  expect(await run("read", tok(4))).toBe(`No post ${tok(4)} in your feeds.`);
  expect(await run("read", "abcdefgh")).toBe("No post abcdefgh in your feeds.");
  expect(await run("read", String(ids[0]))).toBe(`No post ${ids[0]} in your feeds.`);      // a database row number is not an id here
  expect(await run("read")).toBe("Usage: read <id> [--mark] [--json]\n(ids come from posts and search)");
  expect(await run("read", tok(0), tok(1))).toBe(`Unexpected: ${tok(1)}\nUsage: read <id> [--mark] [--json]\n(ids come from posts and search)`);
  expect(await run("read", "abc")).toBe("No post abc in your feeds.");
});

test("mark and star take one id or many, can be undone, and report ids that are not yours", async () => {
  expect(await run("mark", tok(0), tok(1))).toBe("Marked 2 read.");
  expect((await run("posts")).split("\n")[0]).toBe("1 unread post.");
  expect(await run("mark", tok(0), "--unread")).toBe("Marked 1 unread.");
  expect(await run("mark", tok(1), tok(4), "777")).toBe(`Marked 1 read. Not in your feeds: ${tok(4)}, 777.`);
  expect(await run("star", tok(0))).toBe("Starred 1.");
  expect((await run("posts", "--starred")).split("\n")[0]).toBe("2 starred posts.");
  expect(await run("star", tok(0), "--off")).toBe("Unstarred 1.");
  expect(await run("mark")).toBe("Usage: mark <id>… [--unread]");
  expect(await run("star")).toBe("Usage: star <id>… [--off]");
  expect(await run("star", tok(0), "--unread")).toBe("Unknown flag: --unread\nUsage: star <id>… [--off]");
  expect((db.query("SELECT COUNT(*) c FROM user_item_state WHERE user_id = 'u' AND item_id = ?").get(ids[4]) as any).c).toBe(0);   // nothing was written for the stranger's post
});

test("list, stats and search answer in JSON when asked", async () => {
  const feeds = JSON.parse(await run("list", "--json"));
  expect(feeds.feeds).toHaveLength(2);
  expect(feeds.feeds.find((f: any) => f.title === "kottke.org")).toMatchObject({ url: "https://kottke.org/feed", category: "culture", state: "live" });
  expect(JSON.parse(await run("stats", "--json"))).toEqual({ feeds: 2, posts: 4, unread: 3, starred: 1 });
  const s = JSON.parse(await run("search", "kottke", "--json"));
  expect(s.results.map((r: any) => r.title).sort()).toEqual(["Newest from kottke", "Older from kottke"]);
  expect(s.results[0]).toHaveProperty("id"); expect(s.results[0]).toHaveProperty("link");
  expect(await run("list")).toContain("kottke.org");                                   // the plain forms are unchanged
  expect(await run("stats")).toBe("Feeds: 2\nPosts: 4\nUnread: 3\nStarred: 1");
});

test("agents prints a guide to the service: what it is, every command, the formats, and this account's limits", async () => {
  const guide = await run("agents");
  expect(guide).toBe(agentGuide(db, "u", LOCAL_CONTEXT));
  for (const want of ["# Bubo Reader for agents", remoteCommand("posts"), remoteCommand("read <id>"), remoteCommand("mark"), remoteCommand("star"), remoteCommand("search"), remoteCommand("add <url>"), remoteCommand("import"), "--json", "exit status", "Your account"]) expect(guide).toContain(want);
  // Every command the guide names is one the server accepts.
  for (const cmd of new Set([...guide.split(`${remoteCommand()} `).slice(1).map(rest => rest.match(/^([a-z]+)/)).filter(m => m !== null)].map(m => m[1]!))) {
    let answer: unknown;
    try { answer = await runCli(db, "u", [cmd]); } catch (e) { answer = e instanceof Error ? e.message : String(e); }   // a bare `epub` has nothing to export: still a known command
    expect(String(typeof answer === "string" ? answer : JSON.stringify(answer)), cmd).not.toMatch(/Unknown command/);
  }
  expect(agentGuide(db, "u", LOCAL_CONTEXT)).toContain("self-hosted");
  // The guide names every command, except the two that are for people at a terminal.
  for (const c of commandTree(LOCAL_CONTEXT)) if (c.name !== "help" && c.name !== "completions") expect(guide, c.name).toContain(c.name);
  expect(await run("nonsense")).toContain("agents");                                  // discoverable from the unknown-command line
});

// A program tells success from failure by the exit status, so a refusal must be one.
test("a missing post or a bad call is a failure (stderr, exit 1), not a line of ordinary output", async () => {
  for (const args of [["read", "abcdefgh"], ["read"], ["read", tok(4)], ["mark"], ["star"]]) {
    expect(isDenied(await runCli(db, "u", args)), args.join(" ")).toBe(true);
  }
  for (const args of [["posts"], ["read", tok(0)], ["mark", tok(0)], ["mark", tok(0), "777"], ["agents"], ["posts", "--feed", "nothing"]]) {
    expect(typeof (await runCli(db, "u", args)), args.join(" ")).toBe("string");
  }
});

test("no command prints a database row id: every post is named by its token, in text and in JSON", async () => {
  const everything = [await run("posts", "--all"), await run("posts", "--all", "--json"), await run("search", "kottke"), await run("search", "kottke", "--json"), await run("read", tok(0), "--json")].join("\n");
  for (const i of [0, 1, 2, 3]) { expect(everything).toContain(tok(i)); }
  expect(everything).not.toMatch(new RegExp(`\\[(${ids.join("|")})\\]`));
  expect(everything).not.toMatch(new RegExp(`"id": (${ids.join("|")})\\b`));
});
