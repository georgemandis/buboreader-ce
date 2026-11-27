// Search is a place to read: opening a result marks it read, m and s toggle,
// y copies the link, M marks every result read after a dialog.
import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SearchScreen } from "./search";
import { mountScreen } from "../test/ink-harness";
import { clearPostCache } from "../render/post-cache";

let db: Database;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://kottke.org/feed", "kottke.org", null);
  const it = (n: number) => ({ guid: `g${n}`, title: `Agents part ${n}`, link: `https://x.example/${n}`, content: "<p>agents</p>", summary: "", pubDate: new Date(Date.now() - n * 3600_000).toISOString(), author: "", imageUrl: null });
  q.upsertFeedItems(db, f, [it(1), it(2), it(3)]);
});
afterEach(() => closeDatabase(db));
const state = () => db.query("SELECT fi.guid g, COALESCE(s.read, 0) r, COALESCE(s.starred, 0) st FROM feed_items fi LEFT JOIN user_item_state s ON s.item_id = fi.id AND s.user_id = 'u' ORDER BY fi.guid").all() as { g: string; r: number; st: number }[];
const mount = (extra: object = {}) => mountScreen(<SearchScreen db={db} userId="u" onBack={() => {}} onSelectPost={() => {}} {...extra} />, { columns: 130, rows: 30 });
const search = async (s: any, text = "is:unread agents") => { await s.type(text); await s.type("\r"); await sleep(60); };
const guidAtCursor = (s: any) => { const m = /Agents part (\d)/.exec(s.lastFrame().split("\n").find((l: string) => /│\s+Agents part/.test(l)) ?? ""); return m ? `g${m[1]}` : null; };

test("opening a result marks it read; m puts it back; s stars it", async () => {
  const s = mount(); await search(s, "agents");
  const first = guidAtCursor(s)!;
  await s.type("l"); await sleep(40);
  expect(state().find(x => x.g === first)).toMatchObject({ r: 1 });
  await s.type("h"); await s.type("m"); await sleep(30);
  expect(state().find(x => x.g === first)).toMatchObject({ r: 0 });
  await s.type("s"); await sleep(30);
  expect(state().find(x => x.g === first)).toMatchObject({ st: 1 });
  expect(s.lastFrame()).toContain("★");
  await s.type("s"); await sleep(30);
  expect(state().find(x => x.g === first)).toMatchObject({ st: 0 });
  await s.unmount();
});
test("y copies the link of the result under the cursor", async () => {
  const s = mount(); await search(s, "agents");
  const g = guidAtCursor(s)!;
  await s.type("y"); await sleep(30);
  expect(s.lastFrame()).toContain("Copied link");
  expect(s.output()).toContain(`\x1b]52;c;${Buffer.from(`https://x.example/${g.slice(1)}`).toString("base64")}\x07`);
  await s.unmount();
});
test("M asks, then marks every unread result read; n cancels; the list stays put", async () => {
  const s = mount(); await search(s);
  await s.type("M"); await sleep(30);
  expect(s.lastFrame()).toContain("Mark 3 results as read?");
  await s.type("n"); await sleep(30);
  expect(state().every(x => x.r === 0)).toBe(true);
  await s.type("M"); await s.type("y"); await sleep(40);
  expect(state().every(x => x.r === 1)).toBe(true);
  const f = s.lastFrame();
  expect(f).toContain("Marked 3 results as read"); expect(f).toContain("Agents part 1"); expect(f).toContain("3 results");
  await s.type("M"); await sleep(30);
  expect(s.lastFrame()).toContain("Nothing unread here");
  await s.unmount();
});
test("lingering on an unread result marks it read when auto-read is on, and not when it is off", async () => {
  const off = mount(); await search(off, "agents"); await sleep(150);
  expect(state().every(x => x.r === 0)).toBe(true);
  await off.unmount();
  const on = mount({ autoReadMs: 60 }); await search(on, "agents"); await sleep(200);
  expect(state().filter(x => x.r === 1)).toHaveLength(1);
  await on.unmount();
});
