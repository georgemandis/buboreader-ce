import { test, expect } from "bun:test";
import React from "react";
import { PostList } from "./post-list";
import { mountScreen } from "../test/ink-harness";
import type { PostWithState } from "../types";

const post = (i: number, over: Partial<PostWithState> = {}): PostWithState => ({
  id: i, feedId: 1, guid: `g${i}`, title: `Post ${i}`, link: `https://x/${i}`, content: "", summary: "",
  pubDate: new Date(Date.now() - 2 * 86_400_000).toISOString(), author: null, imageUrl: null, read: 0, starred: 0,
  feedTitle: "Daring Fireball", category: "", ...over,
});

test("post rows keep the age and the feed visible even when the title is long and the list is narrow", async () => {
  const long = post(1, { title: "A very long title that goes on and on past the width of the list pane", starred: 1 });
  const s = mountScreen(<PostList posts={[long, post(2)]} selectedIndex={0} width={70} height={10} />, { columns: 70, rows: 12 });
  const row = s.lastFrame().split("\n").find(l => l.includes("A very long"))!;
  expect(row).toMatch(/^ ★\s+2d /);                    // star column, right-aligned age
  expect(row).toContain("…");                           // the title gave way
  expect(row).toContain("Daring Fire");                 // 12-wide feed column (11 chars + …) at a 70-wide list
  expect(row.length).toBeLessThanOrEqual(70);
  await s.unmount();
});

test("the feed column is 16 wide at list widths of 100 and gone under 60", async () => {
  const wide = mountScreen(<PostList posts={[post(1)]} selectedIndex={0} width={100} height={10} />, { columns: 100, rows: 12 });
  expect(wide.lastFrame()).toContain("Daring Fireball");
  await wide.unmount();
  const narrow = mountScreen(<PostList posts={[post(1)]} selectedIndex={0} width={50} height={10} />, { columns: 50, rows: 12 });
  expect(narrow.lastFrame()).not.toContain("Daring");
  expect(narrow.lastFrame()).toContain("Post 1");
  await narrow.unmount();
});

test("indicator rows appear only when there is more above or below", async () => {
  const few = mountScreen(<PostList posts={[post(1), post(2), post(3)]} selectedIndex={0} width={60} height={10} />, { columns: 60, rows: 12 });
  const lines = few.lastFrame().split("\n");
  expect(lines[0]).toContain("Post 1");                 // no blank reserved row on top
  expect(few.lastFrame()).not.toContain("more");
  await few.unmount();
  const many = mountScreen(<PostList posts={Array.from({ length: 30 }, (_, i) => post(i + 1))} selectedIndex={0} width={60} height={10} />, { columns: 60, rows: 12 });
  expect(many.lastFrame()).toMatch(/↓ \d+ more/);
  expect(many.lastFrame().split("\n").length).toBeLessThanOrEqual(10);
  await many.unmount();
});

test("a post with no title shows (untitled) by default and the start of its text when the member asks for it", async () => {
  const { UntitledContext } = await import("../render/untitled");
  const posts = [post(1, { title: "(untitled)", summary: "<p>Shipped the new <b>parser</b> today.</p>" }), post(2, { title: "", summary: "", content: "" }), post(3)];
  const plain = mountScreen(<PostList posts={posts} selectedIndex={0} width={90} height={10} />, { columns: 90, rows: 12 });
  expect(plain.lastFrame()).toContain("(untitled)"); expect(plain.lastFrame()).not.toContain("Shipped the new parser");
  await plain.unmount();
  const s = mountScreen(<UntitledContext.Provider value="text"><PostList posts={posts} selectedIndex={0} width={90} height={10} /></UntitledContext.Provider>, { columns: 90, rows: 12 });
  const f = s.lastFrame();
  expect(f).toContain("Shipped the new parser today.");
  expect(f).toContain("(untitled)");                       // nothing to show for the second post
  expect(f).toContain("Post 3");
  await s.unmount();
});
