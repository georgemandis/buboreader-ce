import { test, expect } from "bun:test";
import type { Command } from "./registry";
import { parseWords, usageRefusal } from "./parse";

const search: Command = { name: "search", summary: "s", args: [{ name: "query", repeat: true }], flags: [{ name: "--json" }] };
const posts: Command = { name: "posts", summary: "s",
  flags: [{ name: "--all" }, { name: "--feed", value: "name" }, { name: "--limit", value: "N" }, { name: "--window", values: ["today", "week"] }] };
const remove: Command = { name: "remove", summary: "s", args: [{ name: "url" }] };
const importC: Command = { name: "import", summary: "s", args: [{ name: "url", optional: true }] };
const help: Command = { name: "help", summary: "s", args: [{ name: "command", optional: true, repeat: true }] };
const completions: Command = { name: "completions", summary: "s",
  args: [{ name: "shell", optional: true }], flags: [{ name: "--as", value: "alias", repeat: true }],
  subcommands: [{ name: "install", summary: "s" }] };
const pair: Command = { name: "note", summary: "s", args: [{ name: "who" }, { name: "text", repeat: true }] };

test("positionals and flags, flags before, between and after", () => {
  expect(parseWords(search, ["--json", "owls", "and", "bats"])).toEqual({ args: ["owls", "and", "bats"], flags: { "--json": true } });
  expect(parseWords(search, ["owls", "--json", "bats"])).toEqual({ args: ["owls", "bats"], flags: { "--json": true } });
  expect(parseWords(search, ["owls", "bats", "--json"])).toEqual({ args: ["owls", "bats"], flags: { "--json": true } });
});

test("a value flag takes the next word, or the part after the first =", () => {
  expect(parseWords(posts, ["--feed", "kottke.org", "--limit", "5"])).toEqual({ args: [], flags: { "--feed": "kottke.org", "--limit": "5" } });
  expect(parseWords(posts, ["--feed=kottke.org", "--limit=5"])).toEqual({ args: [], flags: { "--feed": "kottke.org", "--limit": "5" } });
  expect(parseWords(posts, ["--feed=a=b"])).toEqual({ args: [], flags: { "--feed": "a=b" } });
  expect(parseWords(posts, ["--window", "week"])).toEqual({ args: [], flags: { "--window": "week" } });   // `values` alone makes it a value flag
});

test("a value flag with no value is an error, last or empty", () => {
  expect(parseWords(posts, ["--feed"])).toEqual({ error: "--feed needs a value" });
  expect(parseWords(posts, ["--all", "--limit"])).toEqual({ error: "--limit needs a value" });
  expect(parseWords(posts, ["--feed="])).toEqual({ error: "--feed needs a value" });
  expect(parseWords(posts, ["--feed", ""])).toEqual({ error: "--feed needs a value" });
});

test("a flag that takes no value refuses one", () => {
  expect(parseWords(posts, ["--all=yes"])).toEqual({ error: "--all takes no value" });
});

test("an unknown flag is an error, named without its value", () => {
  expect(parseWords(posts, ["--bogus"])).toEqual({ error: "Unknown flag: --bogus" });
  expect(parseWords(posts, ["--bogus=1"])).toEqual({ error: "Unknown flag: --bogus" });
  expect(parseWords(remove, ["x", "--json"])).toEqual({ error: "Unknown flag: --json" });
});

test("a bare -- ends the flags and is dropped; words after it are positionals", () => {
  expect(parseWords(search, ["--", "--weird"])).toEqual({ args: ["--weird"], flags: {} });
  expect(parseWords(search, ["--json", "--", "--weird", "--"])).toEqual({ args: ["--weird", "--"], flags: { "--json": true } });
  expect(parseWords(pair, ["george", "--", "--text"])).toEqual({ args: ["george", "--text"], flags: {} });
  expect(parseWords(posts, ["--feed", "--"])).toEqual({ args: [], flags: { "--feed": "--" } });   // a value flag takes whatever word is next
});

test("a single dash is a positional", () => {
  expect(parseWords(search, ["-x"])).toEqual({ args: ["-x"], flags: {} });
});

test("a repeat flag keeps every value in order; any other flag given twice keeps the last", () => {
  expect(parseWords(completions, ["--as", "a", "fish", "--as=b", "--as", "c"])).toEqual({ args: ["fish"], flags: { "--as": ["a", "b", "c"] } });
  expect(parseWords(completions, ["--as", "a"])).toEqual({ args: [], flags: { "--as": ["a"] } });
  expect(parseWords(posts, ["--limit", "5", "--limit", "9"])).toEqual({ args: [], flags: { "--limit": "9" } });
});

test("a missing required argument is an error with no reason of its own", () => {
  expect(parseWords(remove, [])).toEqual({ error: "" });
  expect(parseWords(search, [])).toEqual({ error: "" });
  expect(parseWords(search, ["--json"])).toEqual({ error: "" });
  expect(parseWords(pair, ["george"])).toEqual({ error: "" });
});

test("an empty word is no argument at all: a required one is still missing", () => {
  expect(parseWords(remove, [""])).toEqual({ error: "" });
  expect(parseWords(search, ["", ""])).toEqual({ error: "" });
  expect(parseWords(search, ["--", ""])).toEqual({ error: "" });
  expect(parseWords(pair, ["", "george"])).toEqual({ error: "" });            // the one word given is the first argument, the second is missing
  expect(parseWords(search, ["owls", "", "bats"])).toEqual({ args: ["owls", "bats"], flags: {} });
  expect(parseWords(importC, [""])).toEqual({ args: [], flags: {} });
  expect(parseWords(remove, ["a", ""])).toEqual({ args: ["a"], flags: {} });  // not an extra word either
});

test("optional and repeating arguments", () => {
  expect(parseWords(importC, [])).toEqual({ args: [], flags: {} });
  expect(parseWords(importC, ["https://x"])).toEqual({ args: ["https://x"], flags: {} });
  expect(parseWords(help, [])).toEqual({ args: [], flags: {} });
  expect(parseWords(help, ["keys", "remove"])).toEqual({ args: ["keys", "remove"], flags: {} });
});

test("words past the declared arguments are an error unless one repeats", () => {
  expect(parseWords(remove, ["a", "b"])).toEqual({ error: "Unexpected: b" });
  expect(parseWords(importC, ["a", "b"])).toEqual({ error: "Unexpected: b" });
  expect(parseWords(posts, ["x"])).toEqual({ error: "Unexpected: x" });
  expect(parseWords(completions, ["fish", "zsh"])).toEqual({ error: "Unexpected: zsh" });
  expect(parseWords(pair, ["george", "a", "b"])).toEqual({ args: ["george", "a", "b"], flags: {} });
});

test("usageRefusal: the reason, the usage line, the hint, one per line", () => {
  expect(usageRefusal(["remove"], remove)).toEqual({ denied: "Usage: remove <url>" });
  expect(usageRefusal(["remove"], remove, "Unexpected: b")).toEqual({ denied: "Unexpected: b\nUsage: remove <url>" });
  expect(usageRefusal(["remove"], { ...remove, hint: "See: list" }, "")).toEqual({ denied: "Usage: remove <url>\nSee: list" });
  expect(usageRefusal(["keys", "remove"], { ...remove, hint: "See: keys" }, "Unknown flag: --x")).toEqual({ denied: "Unknown flag: --x\nUsage: keys remove <url>\nSee: keys" });
});

test("a fixed list of values is a closed set: anything else is refused, naming the list", () => {
  const pick: Command = { name: "pick", summary: "s",
    args: [{ name: "shell", optional: true, values: ["zsh", "fish", "bash"] }, { name: "word", optional: true, repeat: true, values: ["a", "b"] }],
    flags: [{ name: "--window", values: ["today", "week"] }, { name: "--from", values: ["-"] }, { name: "--feed", value: "name", values: { live: "feedUrls" } }] };
  expect(parseWords(pick, ["zsh", "a", "b", "--window=week", "--from", "-"])).toEqual({ args: ["zsh", "a", "b"], flags: { "--window": "week", "--from": "-" } });
  expect(parseWords(pick, [])).toEqual({ args: [], flags: {} });                                   // an optional one may be left out
  expect(parseWords(pick, ["--window", "year"])).toEqual({ error: "--window takes one of: today, week" });
  expect(parseWords(pick, ["--window=year"])).toEqual({ error: "--window takes one of: today, week" });
  expect(parseWords(pick, ["--from", "names.txt"])).toEqual({ error: "--from takes -" });         // a list of one names it alone
  expect(parseWords(pick, ["tcsh"])).toEqual({ error: "shell is one of: zsh, fish, bash" });
  expect(parseWords(pick, ["zsh", "a", "c"])).toEqual({ error: "word is one of: a, b" });          // every word of a repeating one
  expect(parseWords(pick, ["--", "tcsh"])).toEqual({ error: "shell is one of: zsh, fish, bash" });
  // A live lookup's values are never checked: they are suggestions, as of the moment.
  expect(parseWords(pick, ["--feed", "anything"])).toEqual({ args: [], flags: { "--feed": "anything" } });
});

test("a list marked suggestOnly is Tab's suggestions, not a rule", () => {
  const set: Command = { name: "set", summary: "s",
    args: [{ name: "standing", optional: true, values: ["comp", "free"], suggestOnly: true }], flags: [{ name: "--sort", values: ["seen"], suggestOnly: true }] };
  expect(parseWords(set, ["block", "--sort", "joined"])).toEqual({ args: ["block"], flags: { "--sort": "joined" } });
});
