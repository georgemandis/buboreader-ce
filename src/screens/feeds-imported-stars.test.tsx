import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { FeedsScreen, healthLine } from "./feeds";
import { importedStarsFeed } from "../imports/stars-place";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); importedStarsFeed(db, "u"); });
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

test("Imported stars says what it is, and r and e leave it alone", async () => {
  let fetched = 0;
  const fetchers = { fetchFeed: async () => { fetched++; return { feed: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: "x", status: null, retryAfterSeconds: null } as any; }, discoverFeeds: async () => [] };
  const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 120, rows: 24 });
  await sleep(60);
  expect(s.lastFrame()).toContain("Imported stars");
  expect(s.lastFrame()).toContain("Kept from your old reader");
  await s.type("r"); await sleep(60);
  expect(fetched).toBe(0);
  expect(s.lastFrame()).toContain("nothing to fetch");
  await s.type("e"); await sleep(40);
  expect(s.lastFrame()).not.toMatch(/URL:/);
  await s.unmount();
});

test("the health line for an ordinary feed is unchanged", () => {
  expect(healthLine(null)).toBe(" ");
});

test("i opens Import from another reader, and Esc comes back to Feeds", async () => {
  const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} />, { columns: 120, rows: 24 });
  await sleep(60);
  await s.type("i"); await sleep(60);
  expect(s.lastFrame()).toContain("Bring your feeds and starred posts over from another reader.");
  expect(s.lastFrame()).toContain("Feedbin");
  await s.type("\x1b"); await sleep(60);
  expect(s.lastFrame()).toContain("Imported stars");
  await s.unmount();
});
