// The text field every screen uses, and the same editing in the / filters.
import { test, expect, beforeEach, afterEach } from "bun:test";
import React, { useState } from "react";
import { Text } from "ink";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { LineInput } from "./line-input";
import { PostsScreen } from "../screens/posts";
import { FeedsScreen } from "../screens/feeds";
import { SearchScreen } from "../screens/search";
import { mountScreen } from "../test/ink-harness";
import { clearPostCache } from "../render/post-cache";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const CTRL_A = "\x01", CTRL_E = "\x05", CTRL_K = "\x0b", CTRL_U = "\x15", CTRL_W = "\x17", LEFT = "\x1b[D", HOME = "\x1b[H";

function Field({ onSubmit, initial = "" }: { onSubmit?: (v: string) => void; initial?: string }) {
  const [v, setV] = useState(initial);
  return <Text>[<LineInput value={v} onChange={setV} onSubmit={onSubmit} ghost={v === "fe" ? "ed:" : undefined} placeholder="type here" />]</Text>;
}

test("type, jump to the start, insert, jump to the end, and submit", async () => {
  const sent: string[] = [];
  const s = mountScreen(<Field onSubmit={v => sent.push(v)} />, { columns: 60, rows: 5 });
  expect(s.lastFrame()).toContain("type here");
  await s.type("feed:kottke"); await s.type(CTRL_A); await s.type("-"); await sleep(20);
  expect(s.lastFrame()).toContain("[-feed:kottke");
  await s.type(CTRL_E); await s.type("!"); await s.type(LEFT); await s.type(LEFT); await s.type("X"); await sleep(20);
  expect(s.lastFrame()).toContain("[-feed:kottkXe!");
  await s.type(HOME); await s.type("^"); await s.type("\r");
  expect(sent).toEqual(["^-feed:kottkXe!"]);
  await s.unmount();
});
test("kill keys; the dim suggestion shows only with the cursor at the end", async () => {
  const s = mountScreen(<Field initial="one two three" />, { columns: 60, rows: 5 });
  await s.type(CTRL_W); await sleep(20); expect(s.lastFrame()).toContain("[one two ");
  await s.type(CTRL_A); await s.type(CTRL_K); await sleep(20); expect(s.lastFrame()).toContain("type here");
  await s.type("fe"); await sleep(20); expect(s.lastFrame()).toMatch(/fe.?ed:/);
  await s.type(LEFT); await sleep(20); expect(s.lastFrame()).not.toContain("ed:");
  await s.type(CTRL_U); await sleep(20); expect(s.lastFrame()).toContain("[e");
  await s.unmount();
});

let db: Database;
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const k = q.addFeed(db, "u", "https://kottke.org/feed", "kottke.org", null);
  const d = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", null);
  const it = (g: string, t: string) => ({ guid: g, title: t, link: `https://x/${g}`, content: "", summary: "", pubDate: new Date(Date.now() - 3600_000).toISOString(), author: "", imageUrl: null });
  q.upsertFeedItems(db, k, [it("k1", "A quiet walk")]); q.upsertFeedItems(db, d, [it("d1", "Agents everywhere")]);
});
afterEach(() => closeDatabase(db));

test("Posts / filter: go to the start and negate what was typed", async () => {
  const s = mountScreen(<PostsScreen db={db} userId="u" filter="all" onBack={() => {}} />, { columns: 120, rows: 30 });
  await sleep(60);
  await s.type("/feed:kottke"); await sleep(30);
  expect(s.lastFrame()).toContain("1 of 2"); expect(s.lastFrame()).toContain("A quiet walk");
  await s.type(CTRL_A); await s.type("-"); await sleep(30);
  const f = s.lastFrame();
  expect(f).toContain("/ -feed:kottke"); expect(f).toContain("Agents everywhere"); expect(f).not.toContain("A quiet walk");
  await s.type(CTRL_E); await s.type(" ag"); await sleep(30);
  expect(s.lastFrame()).toContain("/ -feed:kottke ag");
  await s.unmount();
});
test("Posts save-as, Feeds / filter and Search all edit in the middle", async () => {
  const p = mountScreen(<PostsScreen db={db} userId="u" filter="all" onBack={() => {}} />, { columns: 120, rows: 30 });
  await sleep(60); await p.type("/walk\r"); await p.type("S"); await p.type("alks"); await p.type(CTRL_A); await p.type("W"); await p.type("\r"); await sleep(40);
  expect(q.listSavedFilters(db, "u").map(f => f.name)).toEqual(["Walks"]);
  await p.unmount();
  const f = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} />, { columns: 120, rows: 30 });
  await f.type("/ottke"); await f.type(CTRL_A); await f.type("k"); await sleep(30);
  expect(f.lastFrame()).toContain("/ kottke"); expect(f.lastFrame()).toContain("1 of 2");
  await f.unmount();
  const s = mountScreen(<SearchScreen db={db} userId="u" onBack={() => {}} onSelectPost={() => {}} />, { columns: 120, rows: 30 });
  await s.type("gents"); await s.type(CTRL_A); await s.type("a"); await s.type("\r"); await sleep(60);
  expect(s.lastFrame()).toContain("Search: agents"); expect(s.lastFrame()).toContain("Agents everywhere");
  await s.unmount();
});
