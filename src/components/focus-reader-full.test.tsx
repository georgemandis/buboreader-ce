// f and F in the focus reader: the whole article in place of the feed's
// version, the way back, and what the footer and header say.
import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { FocusReader } from "./focus-reader";
import { ChromeProvider, useChromeState } from "./chrome";
import { Text, Box } from "ink";
import { mountScreen } from "../test/ink-harness";
import { LOCAL_CONTEXT } from "../edition/context";
import type { FullArticleDeps } from "../hooks/use-full-article";
import type { FullArticle, FullArticleOutcome } from "../edition/articles";

let db: Database; let posts: any[];
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://kottke.example/feed", "Kottke", "https://kottke.example");
  const item = (guid: string, title: string, day: number) => ({ guid, title, link: `https://www.kottke.example/${guid}`, content: `<p>${title} teaser only</p>`, summary: "", pubDate: `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`, author: null, imageUrl: null });
  q.upsertFeedItems(db, f, [item("a", "Alpha", 5), item("b", "Bravo", 4)] as any);
  posts = q.getUserPostList(db, "u", { filter: "all" });
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const art = (markdown: string): FullArticle => ({ markdown, title: "T", source: "plain", fetchedAt: "2026-11-27T00:00:00Z" });

function fake(stored: Record<number, FullArticle> = {}, sw: "on" | "off" = "on") {
  const calls: { id: number; force: boolean }[] = []; const pending: ((o: FullArticleOutcome) => void)[] = [];
  const deps: FullArticleDeps = { switchFor: () => sw, stored: (_d, id) => stored[id] ?? null, fetch: (_d, _u, _c, post, o) => { calls.push({ id: post.id, force: !!o.force }); return new Promise(res => pending.push(res)); } };
  return { deps, calls, answer: (o: FullArticleOutcome) => pending.shift()!(o) };
}
function Hints() { const { hints } = useChromeState(); return <Text>{"HINTS " + hints.map(h => `${h.key} ${h.label}`).join(" | ")}</Text>; }
function Harness({ deps, readOnly = false }: { deps?: FullArticleDeps; readOnly?: boolean }) {
  const [index, setIndex] = React.useState(0);
  return (
    <ChromeProvider>
      <Box flexDirection="column">
        <FocusReader db={db} posts={posts} index={index} onIndexChange={setIndex} onBack={() => {}} strip={{ label: "Posts" }} readOnly={readOnly} reader={deps ? { userId: "u", ctx: LOCAL_CONTEXT, deps } : undefined} height={20} />
        <Hints />
      </Box>
    </ChromeProvider>
  );
}

test("f fetches the article and shows it in place, marked with its site; f again brings the feed's version back", async () => {
  const f = fake();
  const s = mountScreen(<Harness deps={f.deps} />, { columns: 120, rows: 30 });
  await sleep(40);
  expect(s.lastFrame()).toContain("Alpha teaser only");
  expect(s.lastFrame()).toContain("f full article");
  await s.type("f");
  expect(s.lastFrame()).toContain("Fetching the article…");
  expect(s.lastFrame()).toContain("Alpha teaser only");             // still readable while it fetches
  f.answer({ ok: true, article: art("The whole of Alpha, at length.") }); await sleep(40);
  expect(s.lastFrame()).toContain("The whole of Alpha, at length.");
  expect(s.lastFrame()).not.toContain("Alpha teaser only");
  expect(s.lastFrame()).toContain("Full article · from kottke.example");
  expect(s.lastFrame()).toContain("f feed version");
  expect(s.lastFrame()).toContain("F fetch again");
  await s.type("f");
  expect(s.lastFrame()).toContain("Alpha teaser only");
  expect(s.lastFrame()).toContain("Full article ready (f)");
  await s.unmount();
});

test("a kept article is announced, shown at once, and F fetches it again", async () => {
  const f = fake({ [0]: art("unused") });
  const kept = fake(Object.fromEntries([[posts[0].id, art("Kept whole article.")]]));
  const s = mountScreen(<Harness deps={kept.deps} />, { columns: 120, rows: 30 });
  await sleep(40);
  expect(s.lastFrame()).toContain("Full article ready (f)");
  await s.type("F");                                   // not showing yet: nothing
  expect(kept.calls).toEqual([]);
  await s.type("f");
  expect(s.lastFrame()).toContain("Kept whole article.");
  await s.type("F");
  expect(kept.calls).toEqual([{ id: posts[0].id, force: true }]);
  kept.answer({ ok: true, article: art("Fetched afresh.") }); await sleep(40);
  expect(s.lastFrame()).toContain("Fetched afresh.");
  void f;
  await s.unmount();
});

test("a failure is said and the feed's version stays; the next post starts on its own feed version", async () => {
  const f = fake();
  const s = mountScreen(<Harness deps={f.deps} />, { columns: 120, rows: 30 });
  await sleep(40); await s.type("f");
  f.answer({ ok: false, message: "That site did not let Bubo in." }); await sleep(40);
  expect(s.lastFrame()).toContain("That site did not let Bubo in.");
  expect(s.lastFrame()).toContain("Alpha teaser only");
  await s.type("f"); await s.type("n"); await sleep(40);       // a fetch for Alpha is in flight; the reader moves to Bravo
  f.answer({ ok: true, article: art("ALPHA WHOLE") }); await sleep(40);
  expect(s.lastFrame()).toContain("Bravo teaser only");
  expect(s.lastFrame()).not.toContain("ALPHA WHOLE");
  await s.unmount();
});

test("with the switch off, in a read-only preview, or with no reader given: no hint, and f does nothing", async () => {
  for (const el of [<Harness deps={fake({}, "off").deps} />, <Harness deps={fake().deps} readOnly />, <Harness />]) {
    const s = mountScreen(el, { columns: 120, rows: 30 });
    await sleep(40); await s.type("f"); await sleep(20);
    expect(s.lastFrame()).not.toContain("full article");
    expect(s.lastFrame()).not.toContain("Fetching");
    expect(s.lastFrame()).toContain("Alpha teaser only");
    await s.unmount();
  }
});
