import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { FeedsScreen } from "./feeds";
import { mountScreen } from "../test/ink-harness";

// Help says Ctrl-d and Ctrl-u move half a page in every list. Feeds is a list.

let db: Database;
const ids: number[] = [];
beforeEach(() => {
  db = openDatabase(":memory:"); q.ensureUser(db, "u"); ids.length = 0;
  for (let i = 0; i < 40; i++) ids.push(q.addFeed(db, "u", `https://f${String(i).padStart(2, "0")}.example/rss`, `Feed ${String(i).padStart(2, "0")}`, null));
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const CTRL_D = "\x04", CTRL_U = "\x15";

test("Ctrl-d moves down half a page and Ctrl-u back up", async () => {
  const opened: number[] = [];
  const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={id => { opened.push(id); }} />, { columns: 120, rows: 24 });
  await sleep(60);
  await s.type("\r"); await sleep(40);
  await s.type(CTRL_D); await sleep(40); await s.type("\r"); await sleep(40);
  await s.type(CTRL_U); await sleep(40); await s.type("\r"); await sleep(40);
  expect(opened[0]).toBe(opened[2]);                     // back where it started
  expect(opened[1]).not.toBe(opened[0]);                 // and it did move
  const order = q.getUserSubscriptions(db, "u").map(x => x.feedId);
  expect(order.indexOf(opened[1]!) - order.indexOf(opened[0]!)).toBeGreaterThanOrEqual(5);   // by several rows, not one
  await s.unmount();
});

test("Ctrl-d is not d: it never opens the remove dialog", async () => {
  const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} />, { columns: 120, rows: 24 });
  await sleep(60);
  await s.type(CTRL_D); await sleep(60);
  expect(s.lastFrame()).not.toMatch(/Remove|Unsubscribe/);
  expect(q.getUserSubscriptions(db, "u")).toHaveLength(40);
  await s.unmount();
});
