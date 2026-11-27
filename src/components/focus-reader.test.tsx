import { test, expect, beforeEach, afterEach, mock } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { FocusReader } from "./focus-reader";
import { mountScreen } from "../test/ink-harness";

let db: Database; let posts: any[];
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  const item = (guid: string, title: string, day: number) => ({ guid, title, link: `https://x/${guid}`, content: `<p>${title} body text</p>`, summary: "", pubDate: `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`, author: "" });
  q.upsertFeedItems(db, f, [item("a", "Alpha", 5), item("b", "Bravo", 4), item("c", "Charlie", 3), item("d", "Delta", 2), item("e", "Echo", 1)] as any);
  posts = q.getUserPostList(db, "u", { filter: "all" });
});
afterEach(() => closeDatabase(db));

function Harness(props: Partial<React.ComponentProps<typeof FocusReader>> & { start?: number }) {
  const [index, setIndex] = React.useState(props.start ?? 0);
  return <FocusReader db={db} posts={posts} index={index} onIndexChange={setIndex} onBack={() => {}} strip={{ label: "Posts" }} {...props} />;
}

test("strip shows position, heat, next and previous titles", async () => {
  const s = mountScreen(<Harness start={2} strip={{ label: "Elsewhere · today", heat: 3 }} />, { columns: 120, rows: 30 });
  const f = s.lastFrame();
  expect(f).toContain("▪▪▪  Elsewhere · today · 3/5 · n next · p prev   Delta");
  expect(f).toContain("Charlie body text");
  await s.unmount();
});
test("n and p move and report opens; p at the start stays", async () => {
  const onOpen = mock(() => {});
  const s = mountScreen(<Harness onOpen={onOpen} />, { columns: 120, rows: 30 });
  await s.type("n");
  expect(s.lastFrame()).toContain("2/5 ·"); expect(onOpen).toHaveBeenLastCalledWith(expect.objectContaining({ title: "Bravo" }));
  await s.type("p"); await s.type("p");
  expect(s.lastFrame()).toContain("1/5 ·");
  await s.unmount();
});
test("readOnly suppresses onOpen, s and m; follow offer and a work; Esc goes back", async () => {
  const onOpen = mock(() => {}), onToggleStar = mock(() => {}), onFollow = mock(() => {}), onBack = mock(() => {});
  const s = mountScreen(<Harness readOnly onOpen={onOpen} onToggleStar={onToggleStar} onBack={onBack} followOffer={{ feedTitle: "Daring Fireball", onFollow }} />, { columns: 120, rows: 30 });
  expect(s.lastFrame()).toContain("You don't follow Daring Fireball. a subscribes.");
  await s.type("n"); await s.type("s"); await s.type("m");
  expect(onOpen).not.toHaveBeenCalled(); expect(onToggleStar).not.toHaveBeenCalled();
  await s.type("a"); expect(onFollow).toHaveBeenCalled();
  await s.type("\x1b"); expect(onBack).toHaveBeenCalled();
  await s.unmount();
});
test("s and m call back when not readOnly", async () => {
  const onToggleStar = mock(() => {}), onToggleRead = mock(() => {});
  const s = mountScreen(<Harness onToggleStar={onToggleStar} onToggleRead={onToggleRead} />, { columns: 120, rows: 30 });
  await s.type("s"); await s.type("m");
  expect(onToggleStar).toHaveBeenCalledWith(expect.objectContaining({ title: "Alpha" }));
  expect(onToggleRead).toHaveBeenCalledWith(expect.objectContaining({ title: "Alpha" }));
  await s.unmount();
});
test("the strip truncates the title, never the hints, and never wraps", async () => {
  const s = mountScreen(<Harness start={2} />, { columns: 40, rows: 20 });
  const lines = s.lastFrame().split("\n");
  const stripLine = lines.find(l => l.includes("3/5"))!;
  expect(stripLine).toContain("Posts · 3/5 · n next · p prev");
  expect(stripLine.length).toBeLessThanOrEqual(40);
  expect(lines.filter(l => l.includes("n next")).length).toBe(1);
  // a long next title is cut with an ellipsis
  posts[3].title = "Delta is a very long title that cannot possibly fit on the strip";
  const t = mountScreen(<Harness start={2} />, { columns: 60, rows: 20 });
  const line = t.lastFrame().split("\n").find(l => l.includes("3/5"))!;
  expect(line).toContain("p prev   Delta is");
  expect(line).toContain("…");
  expect(line.length).toBeLessThanOrEqual(60);
  await t.unmount();
  await s.unmount();
});
