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
const art = (markdown: string): FullArticle => ({ markdown, title: "T", source: "plain", fetchedAt: "2026-11-27T00:00:00Z" });
type Post = { id: number; link: string | null };

/** Deps whose fetch resolves only when the test says so. */
function fake(opts: { sw?: "on" | "off" | "supporters" | "unavailable"; stored?: Record<number, FullArticle> } = {}) {
  const calls: { id: number; force: boolean; feedWords: number }[] = [];
  const pending: ((o: FullArticleOutcome) => void)[] = [];
  const deps: FullArticleDeps = {
    switchFor: () => opts.sw ?? "on",
    stored: (_db, id) => opts.stored?.[id] ?? null,
    fetch: (_db, _u, _c, post, o) => { calls.push({ id: post.id, force: !!o.force, feedWords: o.feedWords }); return new Promise(res => pending.push(res)); },
  };
  return { deps, calls, answer: (o: FullArticleOutcome) => pending.shift()!(o) };
}

function Probe({ posts, deps, enabled = true }: { posts: Post[]; deps: FullArticleDeps; enabled?: boolean }) {
  const [i, setI] = React.useState(0);
  const fa = useFullArticle(db, enabled ? who : null, posts[i]!, 17, deps);
  useInput(input => { if (input === "f") fa.toggle(); if (input === "F") fa.refetch(); if (input === "n") setI(x => Math.min(x + 1, posts.length - 1)); });
  return <Text>{`post=${posts[i]!.id} offered=${fa.offered} ready=${fa.ready} showing=${fa.showing} full=${fa.full ? `${fa.full.host}|${fa.full.markdown}` : "-"} status=${fa.status ?? "-"}`}</Text>;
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
  expect(s.lastFrame()).toContain("ready=true showing=true full=kottke.org|Whole. status=-");
  await s.type("f");
  expect(s.lastFrame()).toContain("ready=true showing=false full=- status=-");
  await s.type("f");                                     // kept: shown at once, no second fetch
  expect(s.lastFrame()).toContain("showing=true full=kottke.org|Whole.");
  expect(f.calls.length).toBe(1);
  await s.unmount();
});

test("a stored article is ready on arrival and shows with no fetch; a new post always starts on the feed's version", async () => {
  const f = fake({ stored: { 1: art("Kept one."), 2: art("Kept two.") } });
  const s = mountScreen(<Probe posts={[P1, P2]} deps={f.deps} />, { columns: 160, rows: 5 });
  await sleep(30);
  expect(s.lastFrame()).toContain("post=1 offered=true ready=true showing=false");
  await s.type("f");
  expect(s.lastFrame()).toContain("showing=true full=kottke.org|Kept one.");
  await s.type("n"); await sleep(30);
  expect(s.lastFrame()).toContain("post=2 offered=true ready=true showing=false full=-");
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
