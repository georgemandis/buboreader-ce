import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { PostsScreen } from "./posts";
import { UntitledContext, UNTITLED, postTitle, plainText } from "../render/untitled";
import { mountScreen } from "../test/ink-harness";

// Settings → Untitled posts: "start of the text" has to reach the list a
// reader actually looks at, whose rows are loaded without their content.

let db: Database;
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://micro.example/feed", "Micro", "https://micro.example");
  const item = (guid: string, title: string, content: string, summary = "") => ({ guid, title, link: `https://x/${guid}`, content, summary, pubDate: new Date().toISOString(), author: null, imageUrl: null });
  q.upsertFeedItems(db, f, [
    item("a", UNTITLED, "<p>Walked to the <a href='https://x/lake'>lake</a> this morning &amp; saw a heron.</p>"),
    item("b", UNTITLED, "<p>Body text.</p>", "A summary wins over the body."),
    item("c", "A real title", "<p>This text must not be fetched for the list.</p>"),
    item("d", UNTITLED, `<img src="data:image/png;base64,${"A".repeat(4000)}">`),
  ] as any);
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const mount = (mode: "label" | "text") => mountScreen(<UntitledContext.Provider value={mode}><PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} /></UntitledContext.Provider>, { columns: 140, rows: 30 });

// The list is the left pane; the article pane, right of the divider, shows the
// selected post's own text and must not be mistaken for a list row.
const rowsOf = (frame: string) => frame.split("\n").map(l => l.split("│")[0]!);

test("the list shows the start of the text for untitled posts when the reader asked for it", async () => {
  const s = mount("text"); await sleep(80);
  const rows = rowsOf(s.lastFrame());
  expect(rows.some(l => /Walked to the lake this morning/.test(l))).toBe(true);
  expect(rows.some(l => /A summary wins over the body/.test(l))).toBe(true);
  expect(rows.some(l => /A real title/.test(l))).toBe(true);
  expect(rows.filter(l => /\(untitled\)/.test(l))).toHaveLength(1);   // the picture-only post has no words to show
  await s.unmount();
});

test("and the label when they did not", async () => {
  const s = mount("label"); await sleep(80);
  const rows = rowsOf(s.lastFrame());
  expect(rows.some(l => /Walked to the lake/.test(l))).toBe(false);
  expect(rows.filter(l => /\(untitled\)/.test(l))).toHaveLength(3);
  await s.unmount();
});

test("list rows carry a short excerpt only when asked, only for untitled posts, and never the whole text", () => {
  const plain = q.getUserPostList(db, "u", { filter: "unread" });
  expect(plain.every(r => (r.excerpt ?? "") === "" && r.content === "" && r.summary === "")).toBe(true);   // the default list reads no post bodies
  const rows = q.getUserPostList(db, "u", { filter: "unread", excerpts: true });
  const by = (guid: string) => rows.find(r => r.guid === guid)!;
  expect(by("c").excerpt ?? "").toBe("");
  expect(by("a").excerpt).toContain("Walked to the");
  expect(by("d").excerpt!.length).toBeLessThanOrEqual(600);
  expect(rows.every(r => r.content === "" && r.summary === "")).toBe(true);
  expect(postTitle(by("d"), "text")).toBe(UNTITLED);   // a tag cut off mid-way is not text
});

test("an excerpt is cut-off HTML and is read as such; a whole body is not", () => {
  expect(postTitle({ title: "", excerpt: "<p>Tom &am" }, "text")).toBe("Tom");
  expect(postTitle({ title: "", excerpt: "<p>Tom</p><style>p { color: red" }, "text")).toBe("Tom");
  expect(postTitle({ title: "", excerpt: "<style>p { color: red" }, "text")).toBe(UNTITLED);
  expect(postTitle({ title: "", excerpt: "Read it <a href='https://example.com/a-very-long" }, "text")).toBe("Read it");
  expect(plainText("I <3 this song and more")).toBe("I <3 this song and more");
  expect(postTitle({ title: "", content: "<p>I &lt;3 this song and more</p>" }, "text")).toBe("I <3 this song and more");
});
