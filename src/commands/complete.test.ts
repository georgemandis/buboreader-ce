import { test, expect, beforeEach } from "bun:test";
import { openDatabase } from "../db/database";
import * as q from "../db/queries";
import { LOCAL_CONTEXT } from "../edition/context";
import { commandTree } from "./registry";
import { scriptData, commandDigest } from "./script-data";
import { cmdCompletions } from "./completions";
import { runCli } from "../cli";
import { complete } from "./complete";
import { quoteForServer, clean } from "./values";
import type { Database } from "bun:sqlite";

let db: Database;
const post = (n: number) => ({ guid: `g${n}`, title: `Post ${n}`, link: `https://x.example/${n}`, content: "c", summary: "s", pubDate: new Date(2026, 0, n).toISOString(), author: "a", imageUrl: null });
beforeEach(() => {
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const a = q.addFeed(db, "u", "https://daringfireball.net/feeds/main", "Daring Fireball", null, "Tech News");
  const b = q.addFeed(db, "u", "https://darknetdiaries.com/feed.xml", "Darknet Diaries", null);
  q.upsertFeedItems(db, a, [post(1), post(2)]);
  q.upsertFeedItems(db, b, [post(3)]);
});
const run = (...w: string[]) => complete(db, "u", LOCAL_CONTEXT, w);

test("a feed is offered by address, with its title beside it", () => {
  expect(run("posts", "--feed", "")).toBe("https://daringfireball.net/feeds/main\tDaring Fireball\nhttps://darknetdiaries.com/feed.xml\tDarknet Diaries")   // title A-Z: "Daring" sorts before "Darknet";
});
test("typing part of the title finds the address", () => { expect(run("posts", "--feed", "fireb")).toBe("https://daringfireball.net/feeds/main\tDaring Fireball"); });
test("typing part of the address finds it too", () => { expect(run("remove", "darknet")).toStartWith("https://darknetdiaries.com/feed.xml"); });
test("post ids for read, mark and star, newest unread first", () => {
  const lines = run("mark", "").split("\n");
  expect(lines[0]).toMatch(/^[a-z0-9]{8}\t/);
  expect(lines[0]).toContain("Post 3");
  expect(run("mark", lines[0]!.split("\t")[0]!, "")).not.toBe("");
  expect(run("read", "")).not.toBe("");
  expect(run("star", "")).not.toBe("");
});
test("a category with a space arrives quoted for the server", () => { expect(run("add", "https://x.example/feed", "--category", "")).toBe('"Tech News"'); });
test("nothing for command names, flag names or fixed lists", () => {
  expect(run("po")).toBe(""); expect(run("posts", "--fe")).toBe(""); expect(run("completions", "")).toBe("");
});
test("nothing for an unknown command", () => { expect(run("nope", "")).toBe(""); });
test("--version answers the digest of this key's commands, the one its scripts bake in", () => {
  const digest = run("--version");
  expect(digest).toMatch(/^[0-9a-f]{12}$/);
  expect(digest).toBe(commandDigest(scriptData(commandTree(LOCAL_CONTEXT))));
  for (const shell of ["bash", "zsh", "fish"]) expect(cmdCompletions(LOCAL_CONTEXT, { shell }, "ssh -p 2222 bubo.example.com") as string).toContain(`'${digest}'`);
});
test("a hostile title cannot break the protocol", () => {
  q.addFeed(db, "u", "https://h.example/rss", "A\tB\nC `id` $(id)\x1b[31m", null);
  expect(run("posts", "--feed", "`id`").split("\n").length).toBe(1);
  expect(run("posts", "--feed", "`id`").split("\t").length).toBe(2);
  expect(run("posts", "--feed", "`id`")).toContain("`id` $(id)");
  expect(run("posts", "--feed", "`id`")).not.toContain("\x1b");
});
test("at most 200 candidates", () => {
  for (let i = 0; i < 250; i++) q.addFeed(db, "u", `https://many${i}.example/rss`, `Many ${i}`, null);
  expect(run("posts", "--feed", "many").split("\n").length).toBe(200);
});
test("through the command line it is plain output", async () => {
  expect(await runCli(db, "u", ["__complete", "posts", "--feed", "fireb"])).toBe("https://daringfireball.net/feeds/main\tDaring Fireball");
});
test("the partial may travel with a leading =", async () => {
  expect(run("posts", "--feed", "=")).toBe(run("posts", "--feed", ""));
  expect(run("posts", "--feed", "=fireb")).toBe("https://daringfireball.net/feeds/main\tDaring Fireball");
  expect(run("mark", "=").split("\n")[0]).toMatch(/^[a-z0-9]{8}\t/);
  expect(await runCli(db, "u", ["__complete", "posts", "--feed", "="])).toBe(run("posts", "--feed", ""));
});
test("an address with a quote, space or backslash arrives quoted", () => {
  q.addFeed(db, "u", "https://q.example/it's a\\feed", "Quirky", null);
  expect(run("posts", "--feed", "quirky")).toBe('"https://q.example/it\'s a\\\\feed"\tQuirky');
});
test("a paused subscription is still offered", () => {
  db.run("UPDATE subscriptions SET paused = 1");
  expect(run("posts", "--feed", "fireb")).toContain("daringfireball");
});
test("uncategorized is not offered as a category", () => {
  expect(run("add", "u", "--category", "=")).toBe('"Tech News"');
});
test("quoteForServer", () => {
  expect(quoteForServer("Tech")).toBe("Tech"); expect(quoteForServer("Tech News")).toBe('"Tech News"'); expect(quoteForServer('a "b"')).toBe('"a \\"b\\""'); expect(quoteForServer("it's")).toBe('"it\'s"');
});
test("clean strips control characters and collapses spaces", () => {
  expect(clean("a\tb\nc\x1b\x7f\x85  d")).toBe("abc d");
});
test("a lookup that throws yields nothing", () => {
  db.close();
  expect(run("posts", "--feed", "")).toBe("");
});
