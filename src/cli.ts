import { encodePostId } from "./agent/ids";
import { cmdPosts, cmdRead, cmdMark, cmdStar, listJson, statsJson, postJson } from "./agent/commands";
import { agentGuide } from "./agent/guide";
import { importOpml, importSummary, fetchOpml } from "./feeds/import";
import { notesText } from "./release-notes";
import { hasCredentials, maskCredentials, authRefusal, AUTH_UNSUPPORTED, NEEDS_PASSWORD } from "./feeds/authenticated";
import { Database } from "bun:sqlite";
import * as q from "./db/queries";
import { fetchFeed, discoverFeeds } from "./feeds/fetcher";
import { parseOpml, generateOpml } from "./feeds/opml";
import { buildEpub } from "./epub/build";
import { discoverDevice, uploadEpub } from "./crosspoint/client";
import { basename } from "path";
import { fetchableForUser } from "./feeds/schedule";
import { LOCAL_CONTEXT, EDITION_BOOLEAN_FLAGS, EDITION_VALUE_FLAGS, type SessionContext, type EditionFlags } from "./edition/context";
import { feedRoom, limitsFor, LIMIT_MESSAGES } from "./edition/limits";
import { beforeCommand, runExtraCommand, afterUpdate, type Denied, type CommandContext } from "./edition/commands";
import { commandTree } from "./commands/registry";
import { complete } from "./commands/complete";
import { cmdHelp } from "./commands/help";
import { cmdCompletions } from "./commands/completions";
import { buildHtml } from "./epub/html";
import { remoteCommand } from "./edition/identity";
import { isLocalFeed } from "./imports/stars-place";

export type GlobalFlags = EditionFlags & {
  db?: string;
  userId?: string;
  /** Session-host mode: the Unix socket to listen on (`bubo --host <socket>`, started by the SSH server). */
  host?: string;
  positionals: string[];
};

// Consume only LEADING --db/--user-id global flags (either --name=value or
// --name value form) and the flags the edition defines (edition/context.ts);
// everything from the first other token onward is the subcommand and its
// args, passed through untouched.
export function splitGlobalFlags(argv: string[]): GlobalFlags {
  const result: GlobalFlags = { positionals: [] };
  let i = 0;
  while (i < argv.length && argv[i].startsWith("--")) {
    // "--" ends global flags; the SSH server always inserts it before the
    // client's own arguments so those can never be parsed as globals.
    if (argv[i] === "--") { i += 1; break; }
    const eq = argv[i].indexOf("=");
    const name = eq === -1 ? argv[i].slice(2) : argv[i].slice(2, eq);
    if (eq === -1 && name in EDITION_BOOLEAN_FLAGS) { (result as any)[EDITION_BOOLEAN_FLAGS[name]!] = true; i += 1; continue; }
    if (name !== "db" && name !== "user-id" && name !== "host" && !(name in EDITION_VALUE_FLAGS)) break;
    const value = eq === -1 ? argv[i + 1] : argv[i].slice(eq + 1);
    if (name === "db") result.db = value;
    else if (name === "host") result.host = value;
    else if (name in EDITION_VALUE_FLAGS) (result as any)[EDITION_VALUE_FLAGS[name]!] = value;
    else result.userId = value;
    i += eq === -1 ? 2 : 1;
  }
  result.positionals = argv.slice(i);
  return result;
}

// A CLI result that must be printed to stderr with exit status 1.
export type { Denied };
export const isDenied = (r: unknown): r is Denied => typeof r === "object" && r !== null && "denied" in r;

/** Test seams for the GitHub lookups; production never sets them. */
export type CliContext = CommandContext & { /** Test seam: how `import` fetches the feeds it has just added. */ feedFetcher?: (url: string) => Promise<import("./feeds/fetcher").FetchResult> };

export async function runCli(db: Database, userId: string, args: string[], stdin?: string, stdinBytes?: Uint8Array, ctx: CliContext = LOCAL_CONTEXT): Promise<string | Uint8Array | Denied> {
  // Who may run a command at all, and anything that must happen first, is the edition's (edition/commands.ts).
  const early = await beforeCommand(db, userId, args, ctx, stdin);
  if (early !== undefined) return args[0] === "__complete" ? "" : early;

  // Hidden: the shell completions ask here for what only the server knows. Candidates only, never a refusal or an error.
  if (args[0] === "__complete") {
    try { return complete(db, userId, ctx, args.slice(1)); } catch { return ""; }
  }

  const command = args[0];
  const rest = args.slice(1);

  switch (command) {
    case "add":
      return await cmdAdd(db, userId, rest, ctx);
    case "remove":
      return cmdRemove(db, userId, rest);
    case "list":
      return rest.includes("--json") ? listJson(db, userId) : cmdList(db, userId);
    // The reading actions as commands, for programs (agent/commands.ts); `agents` is the guide to all of it.
    case "posts": return cmdPosts(db, userId, rest);
    case "read": return cmdRead(db, userId, rest);
    case "mark": return cmdMark(db, userId, rest);
    case "star": return cmdStar(db, userId, rest);
    case "agents": return agentGuide(db, userId, ctx);
    case "help": return cmdHelp(ctx, rest);
    case "completions": return cmdCompletions(ctx, rest);
    case "update":
      if (!limitsFor(db, userId, ctx).updateNow) return { denied: LIMIT_MESSAGES.updateNow };
      return await cmdUpdate(db, userId, ctx);
    case "import":
      return await cmdImport(db, userId, rest, stdin, ctx);
    case "export":
      return cmdExport(db, userId);
    case "epub":
    case "html":
    case "crosspoint": {
      if (!limitsFor(db, userId, ctx).exports) return { denied: LIMIT_MESSAGES.exports };
      if (command === "epub") return await cmdEpub(db, userId, rest);
      if (command === "html") return cmdHtml(db, userId, rest);
      return await cmdCrosspoint(rest, stdinBytes);
    }
    case "search":
      return cmdSearch(db, userId, rest.filter(a => a !== "--json").join(" "), ctx, rest.includes("--json"));
    case "stats":
      return rest.includes("--json") ? statsJson(db, userId) : cmdStats(db, userId);
    case "whatsnew":
      return notesText(rest.includes("--all") ? Infinity : 5);
  }
  const extra = await runExtraCommand(db, userId, command ?? "", rest, ctx, stdin);
  if (extra !== undefined) return extra;
  return `Unknown command: ${command}\nAvailable: ${commandTree(ctx).map(c => c.name).join(", ")}`;
}

async function cmdAdd(db: Database, userId: string, args: string[], ctx: SessionContext): Promise<string> {
  let url = args[0];
  if (!url) return "Usage: bubo add <url> [--category <name>]";
  if (hasCredentials(url)) return authRefusal(url);
  if (feedRoom(db, userId, ctx) === 0) return LIMIT_MESSAGES.feeds;
  if (!url.startsWith("http://") && !url.startsWith("https://")) {
    url = `https://${url}`;
  }

  let category = "uncategorized";
  const catIdx = args.indexOf("--category");
  if (catIdx !== -1 && args[catIdx + 1]) {
    category = args[catIdx + 1];
  }

  // Try to fetch as a direct feed first
  let result = await fetchFeed(url);

  // If direct feed parsing failed, try to discover feeds from the page
  if (result.error || !result.feed) {
    if (result.status === 401) return NEEDS_PASSWORD;
    const discovered = (await discoverFeeds(url)).filter(d => !hasCredentials(d.url));
    if (discovered.length > 0) {
      const feedUrl = discovered[0].url;
      result = await fetchFeed(feedUrl);
      if (result.feed) {
        const feedId = q.addFeed(db, userId, feedUrl, result.feed.title, result.feed.siteUrl, category);
        q.upsertFeedItems(db, feedId, result.feed.items);
        q.updateFeedMeta(db, feedId, {
          lastFetched: new Date().toISOString(),
          lastError: null,
          etag: result.etag,
          lastModified: result.lastModified,
        });
        const discoveredNote = discovered.length > 1
          ? ` (discovered ${discovered.length} feeds, using first: ${feedUrl})`
          : ` (discovered feed: ${feedUrl})`;
        return `Added: ${result.feed.title} (${result.feed.items.length} items)${discoveredNote}`;
      }
    }
    if (result.error) return `Error fetching feed: ${result.error}`;
    return `No feed found at ${url}`;
  }

  const feedId = q.addFeed(db, userId, url, result.feed.title, result.feed.siteUrl, category);
  q.upsertFeedItems(db, feedId, result.feed.items);
  q.updateFeedMeta(db, feedId, {
    lastFetched: new Date().toISOString(),
    lastError: null,
    etag: result.etag,
    lastModified: result.lastModified,
  });

  return `Added: ${result.feed.title} (${result.feed.items.length} items)`;
}

function cmdRemove(db: Database, userId: string, args: string[]): string {
  const url = args[0];
  if (!url) return "Usage: bubo remove <url>";
  q.removeFeed(db, userId, url);
  return `Removed: ${url}`;
}

function cmdList(db: Database, userId: string): string {
  const subs = q.getUserSubscriptions(db, userId);
  if (subs.length === 0) return "No feeds subscribed.";

  const lines: string[] = [];
  let currentCat = "";
  for (const s of subs) {
    if (s.category !== currentCat) {
      currentCat = s.category;
      if (currentCat !== "uncategorized") {
        lines.push(`\n[${currentCat}]`);
      }
    }
    const error = s.lastError ? " (error)" : "";
    lines.push(`  ${s.title || s.url}${error}`);
    lines.push(`    ${s.url}`);
  }
  return lines.join("\n");
}

async function cmdUpdate(db: Database, userId: string, ctx: SessionContext): Promise<string> {
  const subs = q.getUserSubscriptions(db, userId);
  if (subs.length === 0) return "No feeds to update.";
  try { return await updateFeeds(db, userId); }
  finally { afterUpdate(db, userId, ctx); }
}

// Fetch health: only feeds that may be fetched right now (not disabled, not
// backing off after a 429, a stalled feed only when its probe is due), and
// every outcome through recordFetchOutcome.
async function updateFeeds(db: Database, userId: string): Promise<string> {
  const feeds = fetchableForUser(db, userId);
  if (feeds.length === 0) {
    const held = db.query(`SELECT COALESCE(SUM(f.fetch_state = 'disabled'), 0) d, COALESCE(SUM(f.fetch_state = 'stalled'), 0) s, COALESCE(SUM(f.backoff_until > ?), 0) b
                           FROM feeds f JOIN subscriptions sub ON sub.feed_id = f.id AND sub.user_id = ? AND sub.paused = 0`).get(new Date().toISOString(), userId) as { d: number; s: number; b: number };
    const parts = [held.d ? `${held.d} disabled` : "", held.s ? `${held.s} stalled` : "", held.b ? `${held.b} waiting after a 429` : ""].filter(Boolean);
    return `No feeds to update right now${parts.length ? `: ${parts.join(", ")}` : ""}.`;
  }

  let updated = 0;
  let errors = 0;
  let newItems = 0;

  const { fetchAllFeeds } = await import("./feeds/fetcher");
  const { recordFetchOutcome } = await import("./feeds/outcome");
  const results = await fetchAllFeeds(feeds, 5, (completed, total, url, error) => {
    process.stderr.write(`\r[${completed}/${total}] ${url.substring(0, 60)}${error ? " ERROR" : ""}    `);
  });

  for (const [feedId, result] of results) {
    let outcome;
    try { outcome = recordFetchOutcome(db, feedId, result, "cli"); }
    catch (e) { errors++; process.stderr.write(`\n${feeds.find(f => f.id === feedId)?.url ?? feedId}: could not save (${e instanceof Error ? e.message : String(e)})\n`); continue; }
    if (result.error) { errors++; continue; }
    if (result.notModified) continue;
    updated++;
    newItems += outcome.newItems;
  }

  // Prune old items
  const pruned = q.pruneOldItems(db);

  process.stderr.write("\n");
  return `Updated ${updated} feed${updated === 1 ? "" : "s"}, ${newItems} new item${newItems === 1 ? "" : "s"}, ${errors} error${errors === 1 ? "" : "s"}${pruned > 0 ? `, ${pruned} old items pruned` : ""}`;
}

// `import` reads OPML from stdin; `import <url>` fetches it from an address. Either way the new feeds are fetched at once (feeds/import.ts).
async function cmdImport(db: Database, userId: string, args: string[], stdin: string | undefined, ctx: CliContext): Promise<string> {
  let xml = stdin;
  if (args[0]) {
    try { xml = await fetchOpml(args[0]); } catch (e) { return e instanceof Error ? e.message : String(e); }
  }
  if (!xml) return "No OPML data received. Pipe OPML to stdin, or give an address: import <url>";
  const progress = process.stderr.isTTY ? (done: number, total: number) => process.stderr.write(`\rFetching ${done}/${total}`) : undefined;
  const r = await importOpml(db, userId, xml, ctx, { onProgress: progress, fetcher: ctx.feedFetcher });
  if (progress && r.imported > 0) process.stderr.write("\n");
  return importSummary(r);
}

function cmdExport(db: Database, userId: string): string {
  const subs = q.getUserSubscriptions(db, userId).filter(s => !isLocalFeed(s.url));   // Imported stars is this reader's own, not a feed
  return generateOpml(subs.map(s => ({
    url: s.url,
    title: s.title || s.url,
    siteUrl: s.siteUrl,
    category: s.category,
  })));
}

function cmdSearch(db: Database, userId: string, query: string, ctx: SessionContext, json = false): string {
  if (!query) return "Usage: bubo search <query>";

  const fullText = limitsFor(db, userId, ctx).fullTextSearch;
  const { runSearch } = require("./search/run") as typeof import("./search/run");
  const results = runSearch(db, userId, query, { fullText });   // the same operators as the Search screen
  if (json) return JSON.stringify({ fullText, results: results.map(r => { const { category: _c, ...rest } = postJson(db, userId, r); return rest; }) }, null, 2);
  const body = results.length === 0 ? "No results found." : results.map(r =>
    `[${encodePostId(db, userId, r.id)}] ${r.title}\n  ${r.feedTitle} | ${r.pubDate}\n  ${r.link}`
  ).join("\n\n");
  return fullText ? body : `${LIMIT_MESSAGES.searchTitles}\n${body}`;
}

function cmdStats(db: Database, userId: string): string {
  const stats = q.getUserStats(db, userId);
  return [
    `Feeds: ${stats.feedCount}`,
    `Posts: ${stats.postCount}`,
    `Unread: ${stats.unreadCount}`,
    `Starred: ${stats.starredCount}`,
  ].join("\n");
}

interface EpubFlags {
  today: boolean;
  since?: string;
  feed?: string;
  starred: boolean;
  unread: boolean;
  post?: number;
}

const EPUB_USAGE = "Usage: bubo epub [--today] [--since YYYY-MM-DD] [--feed <name>] [--starred] [--unread] [--post <id>]";

function parseEpubFlags(args: string[]): EpubFlags | string {
  const flags: EpubFlags = { today: false, starred: false, unread: false };
  for (let i = 0; i < args.length; i++) {
    switch (args[i]) {
      case "--today": flags.today = true; break;
      case "--since": {
        const v = args[++i];
        if (!v || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return `--since needs a date in YYYY-MM-DD form\n${EPUB_USAGE}`;
        flags.since = v; break;
      }
      case "--feed": {
        const v = args[++i];
        if (!v) return `--feed needs a feed name\n${EPUB_USAGE}`;
        flags.feed = v; break;
      }
      case "--starred": flags.starred = true; break;
      case "--unread": flags.unread = true; break;
      case "--post": {
        const n = parseInt(args[++i] ?? "", 10);
        if (!Number.isFinite(n)) return `--post needs a numeric post id (see 'bubo search')\n${EPUB_USAGE}`;
        flags.post = n; break;
      }
      default: return `Unknown flag: ${args[i]}\n${EPUB_USAGE}`;
    }
  }
  return flags;
}

async function cmdEpub(db: Database, userId: string, args: string[]): Promise<string | Uint8Array> {
  const flags = parseEpubFlags(args);
  if (typeof flags === "string") return flags;

  if (process.stdout.isTTY === true) {
    throw new Error("Refusing to write a binary EPUB to your terminal. Redirect it: bubo epub > digest.epub");
  }

  const posts = q.getPostsForExport(db, userId, flags);
  if (posts.length === 0) {
    throw new Error("No posts match the selection.");
  }

  const date = new Date().toISOString().slice(0, 10);
  const title = flags.post !== undefined && posts.length === 1
    ? posts[0].title || "(untitled)"
    : `Bubo Digest — ${date}`;

  process.stderr.write(`Building EPUB from ${posts.length} post${posts.length === 1 ? "" : "s"}...\n`);
  return await buildEpub(posts, { title });
}

// Same selection flags as epub; one self-contained HTML file on stdout.
function cmdHtml(db: Database, userId: string, args: string[]): string {
  const flags = parseEpubFlags(args);
  if (typeof flags === "string") return flags.replace("bubo epub", "bubo html");
  const posts = q.getPostsForExport(db, userId, flags);
  if (posts.length === 0) throw new Error("No posts match the selection.");
  const date = new Date().toISOString().slice(0, 10);
  const title = flags.post !== undefined && posts.length === 1 ? posts[0].title || "(untitled)" : `Bubo Digest — ${date}`;
  return buildHtml(posts, { title });
}

const CROSSPOINT_USAGE = `Usage: bubo crosspoint [file] [--host <ip[:port]>]\n(or pipe an EPUB in: ${remoteCommand("epub --today")} | bubo crosspoint)`;

// Given the args after the "crosspoint" subcommand, return the file positional
// (the first non-flag token that isn't the value of --host), or undefined.
export function crosspointFileArg(args: string[]): string | undefined {
  const hostIdx = args.indexOf("--host");
  const filtered = hostIdx !== -1
    ? args.filter((_, i) => i !== hostIdx && i !== hostIdx + 1)
    : args;
  return filtered.find(a => !a.startsWith("--"));
}

async function cmdCrosspoint(args: string[], stdinBytes?: Uint8Array): Promise<string> {
  let host: string | undefined;
  let port = 81;
  const hostEq = args.find(a => a.startsWith("--host="));
  const hostIdx = args.indexOf("--host");
  const val = hostEq !== undefined ? hostEq.slice("--host=".length) : (hostIdx !== -1 ? args[hostIdx + 1] : undefined);
  if (hostEq !== undefined || hostIdx !== -1) {
    if (!val) return CROSSPOINT_USAGE;
    const [h, p] = val.split(":");
    host = h;
    if (p) port = parseInt(p, 10);
  }

  const file = crosspointFileArg(args);
  let data: Uint8Array;
  let filename: string;
  if (file) {
    const f = Bun.file(file);
    if (!(await f.exists())) throw new Error(`No such file: ${file}`);
    data = new Uint8Array(await f.arrayBuffer());
    filename = basename(file);
  } else if (stdinBytes && stdinBytes.byteLength > 0) {
    data = stdinBytes;
    filename = `bubo-digest-${new Date().toISOString().slice(0, 10)}.epub`;
  } else {
    return CROSSPOINT_USAGE;
  }

  if (!host) {
    process.stderr.write("Looking for a Crosspoint on the local network...\n");
    const device = await discoverDevice();
    if (!device) {
      throw new Error("No Crosspoint found on the network. Is it awake? You can point at it directly with --host <ip>.");
    }
    host = device.host;
    port = device.port;
    process.stderr.write(`Found device at ${host}:${port}\n`);
  }

  process.stderr.write(`Uploading ${filename} (${(data.byteLength / 1024).toFixed(0)} KB)...\n`);
  await uploadEpub(host, port, filename, data, (sent, total) => {
    process.stderr.write(`\r${Math.round((sent / total) * 100)}%`);
  });
  process.stderr.write("\n");
  return `Sent ${filename} to Crosspoint at ${host}:${port}`;
}
