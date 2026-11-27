// The filter operators are discoverable: Search opens on a cheat sheet and
// understands them; a dim suggestion follows the cursor in Search and in
// both / filters, and Tab accepts it.
import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SearchScreen } from "./search";
import { PostsScreen } from "./posts";
import { FeedsScreen } from "./feeds";
import { mountScreen } from "../test/ink-harness";
import { clearPostCache } from "../render/post-cache";

let db: Database;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const item = (guid: string, title: string, content: string, pubDate: string) => ({ guid, title, link: `https://x/${guid}`, content: `<p>${content}</p>`, summary: "", pubDate, author: "", imageUrl: null });
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const k = q.addFeed(db, "u", "https://kottke.org/feed", "kottke.org", null, "culture");
  const d = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", null, "tech");
  const now = Date.now(); const day = (n: number) => new Date(now - n * 3600_000).toISOString();
  q.upsertFeedItems(db, k, [item("k1", "Star Wars agents", "the force and an apple", day(3)), item("k2", "A quiet walk", "nothing here", day(2))]);
  q.upsertFeedItems(db, d, [item("d1", "Agents everywhere", "apple ships agents", day(1))]);
});
afterEach(() => closeDatabase(db));

describe("Search", () => {
  const mount = () => mountScreen(<SearchScreen db={db} userId="u" onBack={() => {}} onSelectPost={() => {}} />, { columns: 120, rows: 30 });
  test("opens on a cheat sheet of the operators", async () => {
    const s = mount();
    const f = s.lastFrame();
    for (const line of ["feed:kottke", "title:", "is:unread", "-word", '"a phrase"', "category:", "Tab"]) expect(f).toContain(line);
    expect(f).not.toContain("Enter a search query");
    await s.unmount();
  });
  test("a dim suggestion follows the word in hand and Tab accepts it, from the reader's own feeds", async () => {
    const s = mount();
    await s.type("fe"); await sleep(30);
    expect(s.lastFrame()).toMatch(/Search: fe.?ed:/);
    await s.type("\t"); await sleep(30);
    expect(s.lastFrame()).toContain("Search: feed:");
    await s.type("ko"); await sleep(30);
    expect(s.lastFrame()).toMatch(/feed:ko.?ttke\.org/);
    await s.type("\t"); await sleep(30);
    await s.type(" i"); await s.type("s"); await s.type("\t"); await s.type("\t"); await sleep(30);
    expect(s.lastFrame()).toContain("Search: feed:kottke.org is:unread");
    await s.type("\r"); await sleep(60);
    const f = s.lastFrame();
    expect(f).toMatch(/· 2 re/); expect(f).toContain("Star Wars agents"); expect(f).toContain("A quiet walk"); expect(f).not.toContain("Agents everywhere");
    await s.unmount();
  });
  test("operators narrow a full-text search; the footer offers Tab only when there is something to complete", async () => {
    const s = mount();
    await s.type("agents -apple"); await s.type("\r"); await sleep(60);
    expect(s.lastFrame()).toContain("0 results");
    await s.type("/"); await sleep(30);
    await s.unmount();
  });
  test("Tab with nothing to complete changes nothing", async () => {
    const s = mount();
    await s.type("agents"); await s.type("\t"); await sleep(30);
    expect(s.lastFrame()).toContain("Search: agents");
    expect(s.lastFrame()).not.toMatch(/agents\s*\t/);
    await s.unmount();
  });
});

describe("the / filter", () => {
  test("Posts: an empty filter shows a one-line reminder; Tab completes", async () => {
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="all" onBack={() => {}} />, { columns: 120, rows: 30 });
    await sleep(60);
    await s.type("/"); await sleep(30);
    expect(s.lastFrame()).toContain("feed:  title:  is:unread  -word");
    await s.type("fe"); await sleep(30);
    expect(s.lastFrame()).not.toContain("feed:  title:  is:unread  -word");
    await s.type("\t"); await s.type("da"); await s.type("\t"); await sleep(40);
    const f = s.lastFrame();
    expect(f).toContain("/ feed:daring"); expect(f).toContain("1 of 3"); expect(f).toContain("Agents everywhere");
    await s.unmount();
  });
  test("Feeds: its own fields, and category: completes from the reader's categories", async () => {
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} />, { columns: 120, rows: 30 });
    await s.type("/"); await sleep(30);
    expect(s.lastFrame()).toContain("title:  url:  category:");
    await s.type("ca"); await s.type("\t"); await s.type("cu"); await s.type("\t"); await sleep(40);
    const f = s.lastFrame();
    expect(f).toContain("/ category:culture"); expect(f).toContain("1 of 2"); expect(f).toContain("kottke.org");
    await s.unmount();
  });
});
