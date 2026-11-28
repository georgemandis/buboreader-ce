// The state behind f and F in the post view: which version is showing, when a
// fetch is in flight, and what the reader is told.
import { test, expect } from "bun:test";
import React from "react";
import { Text, useInput } from "ink";
import { Database } from "bun:sqlite";
import { mountScreen } from "../test/ink-harness";
import { LOCAL_CONTEXT } from "../edition/context";
import { useFullArticle, type FullArticleDeps } from "./use-full-article";
import type { FullArticle, FullArticleOutcome } from "../edition/articles";

const db = null as unknown as Database;
const who = { userId: "u", ctx: LOCAL_CONTEXT };
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const art = (markdown: string, more: Partial<FullArticle> = {}): FullArticle => ({ markdown, title: "T", source: "plain", fetchedAt: "2026-11-27T00:00:00Z", kind: "post", url: "https://www.kottke.org/p1", ...more });
/** Seventeen words, as a feed's teaser might be. */
const TEASER = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen";
type Post = { id: number; link: string | null };

/** Deps whose fetch resolves only when the test says so. */
function fake(opts: { sw?: "on" | "off" | "supporters" | "unavailable"; stored?: Record<number, FullArticle>; mode?: "ask" | "leave" } = {}) {
  const calls: { id: number; force: boolean; feedWords: number; linkedUrl?: string; feedStart?: string }[] = [];
  const pending: ((o: FullArticleOutcome) => void)[] = [];
  const starts: string[] = [];
  const deps: FullArticleDeps = {
    switchFor: () => opts.sw ?? "on",
    stored: (_db, id) => opts.stored?.[id] ?? null,
    linkMode: () => opts.mode ?? "ask",
    fetch: (_db, _u, _c, post, o) => { calls.push({ id: post.id, force: !!o.force, feedWords: o.feedWords, ...(o.linkedUrl ? { linkedUrl: o.linkedUrl } : {}) }); starts.push(o.feedStart ?? ""); return new Promise(res => pending.push(res)); },
  };
  return { deps, calls, starts, answer: (o: FullArticleOutcome) => pending.shift()!(o) };
}

function Probe({ posts, deps, enabled = true, markdown = TEASER }: { posts: Post[]; deps: FullArticleDeps; enabled?: boolean; markdown?: string }) {
  const [i, setI] = React.useState(0);
  const fa = useFullArticle(db, enabled ? who : null, posts[i]!, markdown, deps);
  useInput((input, key) => { if (key.escape) fa.dismiss(); else if (/^[1-9]$/.test(input)) fa.choose(Number(input)); else if (input === "f") fa.toggle(); if (input === "F") fa.refetch(); if (input === "n") setI(x => Math.min(x + 1, posts.length - 1)); });
  return <Text>{`post=${posts[i]!.id} offered=${fa.offered} ready=${fa.ready ? fa.readyKind : false} showing=${fa.showing} full=${fa.full ? `${fa.full.kind === "linked" ? "LINKED " : ""}${fa.full.host}|${fa.full.markdown}` : "-"} status=${fa.status ?? "-"} choices=${fa.choices ? fa.choices.map(c => c.host).join(",") : "-"}`}</Text>;
}
const P1 = { id: 1, link: "https://www.kottke.org/p1" }, P2 = { id: 2, link: "https://b.example/p2" };

test("f fetches, shows the article with its host, and f again goes back to the feed's version", async () => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} />, { columns: 160, rows: 5 });
  await sleep(30);
  expect(s.lastFrame()).toContain("offered=true ready=false showing=false full=- status=-");
  await s.type("f");
  expect(s.lastFrame()).toContain("showing=false full=- status=Fetching the article…");
  expect(f.calls).toEqual([{ id: 1, force: false, feedWords: 17 }]);
  await s.type("f");                                     // a second press while fetching asks nothing more
  expect(f.calls.length).toBe(1);
  f.answer({ ok: true, article: art("Whole.") }); await sleep(30);
  expect(s.lastFrame()).toContain("ready=post showing=true full=kottke.org|Whole. status=-");
  await s.type("f");
  expect(s.lastFrame()).toContain("ready=post showing=false full=- status=-");
  await s.type("f");                                     // kept: shown at once, no second fetch
  expect(s.lastFrame()).toContain("showing=true full=kottke.org|Whole.");
  expect(f.calls.length).toBe(1);
  await s.unmount();
});

test("a stored article is ready on arrival and shows with no fetch; a new post always starts on the feed's version", async () => {
  const f = fake({ stored: { 1: art("Kept one."), 2: art("Kept two.") } });
  const s = mountScreen(<Probe posts={[P1, P2]} deps={f.deps} />, { columns: 160, rows: 5 });
  await sleep(30);
  expect(s.lastFrame()).toContain("post=1 offered=true ready=post showing=false");
  await s.type("f");
  expect(s.lastFrame()).toContain("showing=true full=kottke.org|Kept one.");
  await s.type("n"); await sleep(30);
  expect(s.lastFrame()).toContain("post=2 offered=true ready=post showing=false full=-");
  expect(f.calls).toEqual([]);
  await s.unmount();
});

test("a failure says why for a few seconds and leaves the feed's version", async () => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} />, { columns: 160, rows: 5 });
  await sleep(30); await s.type("f");
  f.answer({ ok: false, message: "That site did not let Bubo in." }); await sleep(30);
  expect(s.lastFrame()).toContain("showing=false full=- status=That site did not let Bubo in.");
  await s.unmount();
});

test("an answer that arrives after the reader moved on never shows on the other post", async () => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1, P2]} deps={f.deps} />, { columns: 160, rows: 5 });
  await sleep(30); await s.type("f"); await s.type("n"); await sleep(30);
  expect(s.lastFrame()).toContain("post=2 offered=true ready=false showing=false full=- status=-");
  f.answer({ ok: true, article: art("For post one.") }); await sleep(40);
  expect(s.lastFrame()).toContain("post=2 offered=true ready=false showing=false full=- status=-");
  await s.unmount();
});

test("F fetches again only while the full article is showing", async () => {
  const f = fake({ stored: { 1: art("Old.") } });
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} />, { columns: 160, rows: 5 });
  await sleep(30);
  await s.type("F");
  expect(f.calls).toEqual([]);
  await s.type("f"); await s.type("F");
  expect(f.calls).toEqual([{ id: 1, force: true, feedWords: 17 }]);
  expect(s.lastFrame()).toContain("showing=true full=kottke.org|Old. status=Fetching the article…");
  f.answer({ ok: true, article: art("New.") }); await sleep(30);
  expect(s.lastFrame()).toContain("showing=true full=kottke.org|New. status=-");
  await s.type("F");
  f.answer({ ok: false, message: "Fetched a moment ago; try again in a minute." }); await sleep(30);
  expect(s.lastFrame()).toContain("showing=true full=kottke.org|New. status=Fetched a moment ago; try again in a minute.");
  await s.unmount();
});

test.each([
  ["the switch is off", { sw: "off" as const }, [P1], true],
  ["it is for supporters", { sw: "supporters" as const }, [P1], true],
  ["there is no reader (a read-only preview)", {}, [P1], false],
  ["the post has no link", {}, [{ id: 3, link: null }], true],
  ["the link is not a web address", {}, [{ id: 4, link: "mailto:a@b.example" }], true],
])("nothing is offered and f does nothing when %s", async (_why, o, posts, enabled) => {
  const f = fake({ ...o, stored: { 1: art("Kept.") } });
  const s = mountScreen(<Probe posts={posts} deps={f.deps} enabled={enabled} />, { columns: 160, rows: 5 });
  await sleep(30); await s.type("f"); await s.type("F");
  expect(s.lastFrame()).toContain("offered=false ready=false showing=false full=- status=-");
  expect(f.calls).toEqual([]);
  await s.unmount();
});

test("a silent refusal (an empty message) shows nothing", async () => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} />, { columns: 160, rows: 5 });
  await sleep(30); await s.type("f");
  f.answer({ ok: false, message: "" }); await sleep(30);
  expect(s.lastFrame()).toContain("showing=false full=- status=-");
  await s.unmount();
});

// Link posts (0.25.0): when the post's own page has nothing more, follow what it links to.
const NOTHING: FullArticleOutcome = { ok: false, nothingMore: true, message: "The feed already has the whole post." };
const ONE = "Someone built [a robot that folds laundry](https://robots.example/laundry), slowly.";
const TWO = "See [the essay](https://mag.example/essay) and [the rebuttal](https://www.other.example/reply), both good.";
const linkedArt = (md: string, url: string) => art(md, { kind: "linked", url });

test("the feed's opening words go along with the first request", async () => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} markdown={ONE} />, { columns: 200, rows: 5 });
  await sleep(30); await s.type("f");
  expect(f.starts).toEqual(["Someone built a robot that folds laundry, slowly."]);
  await s.unmount();
});

test("nothing more on the post's page and one link in its text: still asked, and fetched only when the reader says so", async () => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} markdown={ONE} />, { columns: 200, rows: 5 });
  await sleep(30); await s.type("f");
  f.answer(NOTHING); await sleep(30);
  expect(f.calls.length).toBe(1);                                   // nothing a post links to is fetched unasked
  expect(s.lastFrame()).toContain("status=- choices=robots.example");
  await s.type("1"); await sleep(30);
  expect(f.calls.map(c => c.linkedUrl)).toEqual([undefined, "https://robots.example/laundry"]);
  expect(s.lastFrame()).toContain("status=Fetching the article…");
  f.answer({ ok: true, article: linkedArt("The robot, at length.", "https://robots.example/laundry") }); await sleep(30);
  expect(s.lastFrame()).toContain("showing=true full=LINKED robots.example|The robot, at length. status=- choices=-");
  await s.unmount();
});

test("two links and 'ask me': a choice is offered; a number fetches that one, Esc or moving on drops the question", async () => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1, P2]} deps={f.deps} markdown={TWO} />, { columns: 200, rows: 5 });
  await sleep(30); await s.type("f"); f.answer(NOTHING); await sleep(30);
  expect(s.lastFrame()).toContain("showing=false full=- status=- choices=mag.example,other.example");
  expect(f.calls.length).toBe(1);
  await s.type("7");                                  // not one of the choices: nothing
  expect(f.calls.length).toBe(1);
  await s.type("\x1b"); await sleep(30);
  expect(s.lastFrame()).toContain("choices=-");
  await s.type("f"); await sleep(30);                 // asks again (the page's answer is remembered by the edition; here the fake is asked anew)
  f.answer(NOTHING); await sleep(30);
  await s.type("2"); await sleep(30);
  expect(f.calls.at(-1)).toEqual({ id: 1, force: false, feedWords: 8, linkedUrl: "https://www.other.example/reply" });
  expect(s.lastFrame()).toContain("status=Fetching the article… choices=-");
  f.answer({ ok: true, article: linkedArt("The rebuttal.", "https://www.other.example/reply") }); await sleep(30);
  expect(s.lastFrame()).toContain("full=LINKED other.example|The rebuttal.");
  await s.unmount();

  const g = fake();
  const t = mountScreen(<Probe posts={[P1, P2]} deps={g.deps} markdown={TWO} />, { columns: 200, rows: 5 });
  await sleep(30); await t.type("f"); g.answer(NOTHING); await sleep(30);
  expect(t.lastFrame()).toContain("choices=mag.example,other.example");
  await t.type("n"); await sleep(30);
  expect(t.lastFrame()).toContain("post=2");
  expect(t.lastFrame()).toContain("choices=-");
  expect(g.calls.length).toBe(1);
  await t.unmount();
});

test("'leave them' just says the feed has it, and reads no links", async () => {
  const g = fake({ mode: "leave" });
  const t = mountScreen(<Probe posts={[P1]} deps={g.deps} markdown={TWO} />, { columns: 200, rows: 5 });
  await sleep(30); await t.type("f"); g.answer(NOTHING); await sleep(30);
  expect(g.calls.length).toBe(1);
  expect(t.lastFrame()).toContain("status=The feed already has the whole post. choices=-");
  await t.unmount();
});

test.each([
  ["no links at all", "Just a thought, nothing linked.", "The feed already has the whole post."],
  ["only a video", "[Patti Smith's Tiny Desk Concert](https://www.youtube.com/watch?v=abc).", "It links to a video, not an article."],
  ["only a file", "[The report](https://gov.example/report.pdf).", "It links to a file, not an article."],
])("nothing more and %s: said plainly, nothing fetched", async (_what, markdown, message) => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} markdown={markdown} />, { columns: 200, rows: 5 });
  await sleep(30); await s.type("f"); f.answer(NOTHING); await sleep(30);
  expect(f.calls.length).toBe(1);
  expect(s.lastFrame()).toContain(`status=${message} choices=-`);
  await s.unmount();
});

test("a linked page that fails says why; a kept linked article shows at once, as linked, with no question", async () => {
  const f = fake();
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} markdown={ONE} />, { columns: 200, rows: 5 });
  await sleep(30); await s.type("f"); f.answer(NOTHING); await sleep(30);
  await s.type("1"); await sleep(30);
  f.answer({ ok: false, message: "That site did not let Bubo in." }); await sleep(30);
  expect(s.lastFrame()).toContain("showing=false full=- status=That site did not let Bubo in.");
  await s.unmount();
  const kept = fake({ stored: { 1: linkedArt("Kept linked piece.", "https://robots.example/laundry") }, mode: "leave" });
  const t = mountScreen(<Probe posts={[P1]} deps={kept.deps} markdown={TWO} />, { columns: 200, rows: 5 });
  await sleep(30); await t.type("f");
  expect(t.lastFrame()).toContain("showing=true full=LINKED robots.example|Kept linked piece.");
  expect(kept.calls).toEqual([]);
  await t.unmount();
});

// 0.25.1: a different link can be picked; and the announcement names what is kept.
test("with a linked article showing and several links in the post, F asks again and the pick replaces what was kept", async () => {
  const f = fake({ stored: { 1: linkedArt("The essay.", "https://mag.example/essay") } });
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} markdown={TWO} />, { columns: 200, rows: 5 });
  await sleep(30);
  expect(s.lastFrame()).toContain("ready=linked");
  await s.type("f"); await s.type("F"); await sleep(30);
  expect(s.lastFrame()).toContain("choices=mag.example,other.example");
  expect(f.calls).toEqual([]);
  await s.type("2"); await sleep(30);
  expect(f.calls).toEqual([{ id: 1, force: false, feedWords: 8, linkedUrl: "https://www.other.example/reply" }]);
  f.answer({ ok: true, article: linkedArt("The rebuttal.", "https://www.other.example/reply") }); await sleep(30);
  expect(s.lastFrame()).toContain("full=LINKED other.example|The rebuttal.");
  await s.unmount();
});

test("with a linked article showing and only one link, F just fetches it again; a post's own article says 'post'", async () => {
  const f = fake({ stored: { 1: linkedArt("The robot.", "https://robots.example/laundry") } });
  const s = mountScreen(<Probe posts={[P1]} deps={f.deps} markdown={ONE} />, { columns: 200, rows: 5 });
  await sleep(30); await s.type("f"); await s.type("F"); await sleep(30);
  expect(f.calls).toEqual([{ id: 1, force: true, feedWords: 8 }]);
  expect(s.lastFrame()).toContain("choices=-");
  await s.unmount();
  const g = fake({ stored: { 1: art("Own page.") } });
  const t = mountScreen(<Probe posts={[P1]} deps={g.deps} markdown={TWO} />, { columns: 200, rows: 5 });
  await sleep(30);
  expect(t.lastFrame()).toContain("ready=post");
  await t.unmount();
});

test("length is measured sensibly for text written without spaces", () => {
  const { wordCount } = require("./use-full-article");
  expect(wordCount("日本語の文章は単語の間に空白を入れません。")).toBeGreaterThanOrEqual(8);
  expect(wordCount("four plain English words")).toBe(4);
});
