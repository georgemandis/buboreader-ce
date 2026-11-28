// f and F on the Posts screen in two panes: from the list with the article
// beside it, and from the article pane.
import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { Text, Box } from "ink";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { PostsScreen } from "./posts";
import { ChromeProvider, useChromeState } from "../components/chrome";
import { mountScreen } from "../test/ink-harness";
import type { FullArticleDeps } from "../hooks/use-full-article";
import type { FullArticle, FullArticleOutcome } from "../edition/articles";

let db: Database; let ids: number[];
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://kottke.example/feed", "Kottke", "https://kottke.example");
  const item = (guid: string, title: string, day: number) => ({ guid, title, link: `https://kottke.example/${guid}`, content: `<p>${title} teaser only</p>`, summary: "", pubDate: `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`, author: "", imageUrl: null });
  q.upsertFeedItems(db, f, [item("a", "Alpha", 5), item("b", "Bravo", 4)] as any);
  ids = q.getUserPostList(db, "u", { filter: "all" }).map(p => p.id);
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const art = (markdown: string): FullArticle => ({ markdown, title: "T", source: "plain", fetchedAt: "2026-11-27T00:00:00Z", kind: "post", url: "https://kottke.example/a" });
function fake(sw: "on" | "off" = "on") {
  const calls: { id: number; force: boolean }[] = []; const pending: ((o: FullArticleOutcome) => void)[] = [];
  const deps: FullArticleDeps = { switchFor: () => sw, linkMode: () => "ask", stored: () => null, fetch: (_d, _u, _c, post, o) => { calls.push({ id: post.id, force: !!o.force }); return new Promise(res => pending.push(res)); } };
  return { deps, calls, answer: (o: FullArticleOutcome) => pending.shift()!(o) };
}
function Hints() { const { hints } = useChromeState(); return <Text>{"HINTS " + hints.map(h => `${h.key} ${h.label}`).join(" | ")}</Text>; }
const mount = (deps: FullArticleDeps, more: object = {}) => mountScreen(
  <ChromeProvider><Box flexDirection="column"><PostsScreen db={db} userId="u" filter="all" onBack={() => {}} fullArticleDeps={deps} {...more} /><Hints /></Box></ChromeProvider>, { columns: 140, rows: 30 });

test("from the list, f fetches the article beside it; f again brings the feed's version back", async () => {
  const f = fake();
  const s = mount(f.deps);
  await sleep(60);
  expect(s.lastFrame()).toContain("Alpha teaser only");
  expect(s.lastFrame()).toContain("f full article");
  await s.type("f");
  expect(s.lastFrame()).toContain("Fetching the article…");
  expect(f.calls).toEqual([{ id: ids[0]!, force: false }]);
  f.answer({ ok: true, article: art("The whole of Alpha.") }); await sleep(60);
  expect(s.lastFrame()).toContain("The whole of Alpha.");
  expect(s.lastFrame()).toContain("Full article · from kottke.example");
  expect(s.lastFrame()).toContain("f feed version");
  expect(s.lastFrame()).not.toContain("F fetch again");          // the list does not own F
  await s.type("F"); expect(f.calls.length).toBe(1);
  await s.type("f");
  expect(s.lastFrame()).toContain("Alpha teaser only");
  await s.unmount();
});

test("in the article pane, F fetches again; moving to another post shows its own feed version", async () => {
  const f = fake();
  const s = mount(f.deps);
  await sleep(60); await s.type("f");
  f.answer({ ok: true, article: art("The whole of Alpha.") }); await sleep(60);
  await s.type("l"); await sleep(30);                              // into the article pane
  expect(s.lastFrame()).toContain("F fetch again");
  await s.type("F");
  expect(f.calls).toEqual([{ id: ids[0]!, force: false }, { id: ids[0]!, force: true }]);
  f.answer({ ok: true, article: art("Alpha, fetched afresh.") }); await sleep(60);
  expect(s.lastFrame()).toContain("Alpha, fetched afresh.");
  await s.type("h"); await s.type("j"); await sleep(60);
  expect(s.lastFrame()).toContain("Bravo teaser only");
  expect(s.lastFrame()).not.toContain("Alpha, fetched afresh.");
  await s.unmount();
});

test("with the switch off there is no hint and f does nothing", async () => {
  const f = fake("off");
  const s = mount(f.deps);
  await sleep(60); await s.type("f");
  expect(s.lastFrame()).not.toContain("full article");
  expect(f.calls).toEqual([]);
  await s.unmount();
});

test("in focus layout the list alone does not fetch (there is no article beside it); the open reader does", async () => {
  const f = fake();
  const s = mount(f.deps, { layout: "focus" });
  await sleep(60); await s.type("f");
  expect(f.calls).toEqual([]);
  await s.type("\r"); await sleep(60);                             // open the focus reader
  expect(s.lastFrame()).toContain("f full article");
  await s.type("f");
  expect(f.calls).toEqual([{ id: ids[0]!, force: false }]);
  await s.unmount();
});
