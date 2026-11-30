import type { Command, Flag } from "./registry";
import { remoteCommand } from "../edition/identity";

// The commands every edition has, in the order "Available:" lists them.
// Each command's words are declared here and read by parse.ts before its handler
// runs; a handler checks only what a word means (a date, a post id), never its shape.

// Words only: a Tab press, help and the completion scripts read this tree, and
// it names no handler. What each command runs is attached by core-handlers.ts,
// which only the dispatcher loads (startup-graph.test-util.ts keeps it so).

const FEED_URLS = { live: "feedUrls" } as const;
const POST_IDS = { live: "postIds" } as const;

// epub and html take the same selection.
const SELECTION: Flag[] = [
  { name: "--today", summary: "posts from today" },
  { name: "--since", value: "YYYY-MM-DD", summary: "posts since a date" },
  { name: "--feed", value: "address or name", values: FEED_URLS, summary: "one feed" },
  { name: "--starred", summary: "starred posts" },
  { name: "--unread", summary: "unread posts" },
  { name: "--post", value: "id", values: POST_IDS, summary: "one post" },
];

export const CORE_COMMANDS: Command[] = [
  { name: "add", summary: "subscribe to a feed", args: [{ name: "url" }],
    flags: [{ name: "--category", value: "name", values: { live: "categories" }, summary: "file it under a category" }] },
  { name: "remove", summary: "unsubscribe from a feed", args: [{ name: "url", values: FEED_URLS }] },
  { name: "list", summary: "your feeds", flags: [{ name: "--json", summary: "as JSON" }] },
  { name: "update", summary: "fetch every feed now" },
  { name: "import", summary: "import feeds from OPML (stdin, or an address)", args: [{ name: "url", optional: true }] },
  { name: "export", summary: "your feeds as OPML" },
  { name: "epub", summary: "your posts as an EPUB", flags: SELECTION },
  { name: "html", summary: "your posts as one HTML page", flags: SELECTION },
  { name: "crosspoint", summary: "send an EPUB to a Crosspoint reader on your network",
    args: [{ name: "file", optional: true }],
    flags: [{ name: "--host", value: "ip[:port]", summary: "the device's address" }],
    hint: `(or pipe an EPUB in: ${remoteCommand("epub --today")} | bubo crosspoint)` },
  { name: "search", summary: "search your posts", args: [{ name: "query", repeat: true }],
    flags: [{ name: "--json", summary: "as JSON" }] },
  { name: "posts", summary: "list posts",
    flags: [
      { name: "--all", summary: "read and unread" },
      { name: "--starred", summary: "starred posts" },
      { name: "--feed", value: "address or name", values: FEED_URLS, summary: "one feed" },
      { name: "--limit", value: "N", summary: "how many" },
      { name: "--json", summary: "as JSON" },
    ] },
  { name: "read", summary: "read one post", args: [{ name: "id", values: POST_IDS }],
    flags: [{ name: "--mark", summary: "mark it read" }, { name: "--json", summary: "as JSON" }],
    hint: "(ids come from posts and search)" },
  { name: "mark", summary: "mark posts read", args: [{ name: "id", values: POST_IDS, repeat: true }],
    flags: [{ name: "--unread", summary: "mark unread instead" }] },
  { name: "star", summary: "star posts", args: [{ name: "id", values: POST_IDS, repeat: true }],
    flags: [{ name: "--off", summary: "unstar instead" }] },
  { name: "stats", summary: "your reading numbers", flags: [{ name: "--json", summary: "as JSON" }] },
  { name: "whatsnew", summary: "recent release notes", flags: [{ name: "--all", summary: "every release" }] },
  { name: "agents", summary: "a guide for programs that drive this command line" },
  { name: "help", summary: "describe the commands", args: [{ name: "command", optional: true, repeat: true }] },
  { name: "completions", summary: "shell completions",
    args: [{ name: "shell", optional: true, values: ["zsh", "fish", "bash"] }],
    flags: [{ name: "--as", value: "alias", summary: "also complete this alias (repeatable)", repeat: true }],
    subcommands: [{ name: "install", summary: "an installer: pipe it to sh",
      args: [{ name: "shell", optional: true, values: ["zsh", "fish", "bash"] }],
      flags: [{ name: "--as", value: "alias", summary: "also complete this alias (repeatable)", repeat: true }] }] },
  { name: "__complete", summary: "candidates for the shell, one per line", hidden: true, args: [{ name: "word", repeat: true, optional: true }] },
];
