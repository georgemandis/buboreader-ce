import { test, expect } from "bun:test";
import React from "react";
import { ArticleView } from "./article-view";
import { mountScreen } from "../test/ink-harness";
import type { PostWithState } from "../types";

const base: PostWithState = {
  id: 1, feedId: 1, guid: "g", title: "Why your terminal is slower than you think", link: "https://jvns.ca/slow", content: "<p>Body</p>", summary: "",
  pubDate: new Date(Date.now() - 2 * 86_400_000).toISOString(), author: "Julia Evans", imageUrl: null, read: 0, starred: 0, feedTitle: "Julia Evans", category: "",
};

test("the article header shows a human date and puts the star before the title; the header height never changes", async () => {
  const plain = mountScreen(<ArticleView post={base} width={80} height={20} />, { columns: 80, rows: 24 });
  const f1 = plain.lastFrame();
  expect(f1).toMatch(/Julia Evans · jvns\.ca · 2d ago \(\w{3} \d{1,2}, \d{4}\)/);
  expect(f1).not.toMatch(/\d{4}-\d{2}-\d{2}T/);
  const bodyRow1 = f1.split("\n").findIndex(l => l.includes("Body"));
  await plain.unmount();
  const starred = mountScreen(<ArticleView post={{ ...base, starred: 1 }} width={80} height={20} />, { columns: 80, rows: 24 });
  const f2 = starred.lastFrame();
  expect(f2).toContain("★ Why your terminal");
  expect(f2).not.toContain("★ Starred");
  expect(f2.split("\n").findIndex(l => l.includes("Body"))).toBe(bodyRow1);
  await starred.unmount();
});
