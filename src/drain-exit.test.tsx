// A drain reaching a live App: the countdown in the header, the reader's
// place saved at the deadline, a clean exit carrying the version.
import { test, expect, beforeEach, afterEach, mock } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { EventEmitter } from "events";
import { mkdtempSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { openDatabase, closeDatabase } from "./db/database";
import * as q from "./db/queries";
import { clearPostCache } from "./render/post-cache";
import { App } from "./app";
import { mountScreen, unmountAll } from "./test/ink-harness";

const ME = "A1qb0xN3DrainDrainDrai";
let db: Database;
let ids: number[];
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:");
  q.ensureUser(db, ME);
  const a = q.addFeed(db, ME, "https://a.example/feed", "A feed", null);
  const h = 3_600_000;
  q.upsertFeedItems(db, a, [1, 2, 3].map(i => ({ guid: `a${i}`, title: `Alpha post ${i}`, link: `https://a.example/${i}`, content: `<p>Alpha body ${i}</p>`, summary: "", pubDate: new Date(Date.now() - i * h).toISOString(), author: null, imageUrl: null })));
  ids = (db.query("SELECT id FROM feed_items ORDER BY pub_date DESC").all() as { id: number }[]).map(r => r.id);
});
afterEach(() => { unmountAll(); closeDatabase(db); });

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// The deadline counts from when the file is written, so a test arms it after Home is up.
const arm = (dir: string, deadlineMs: number) =>
  writeFileSync(join(dir, "drain.json"), JSON.stringify({ version: "0.17.0", deadline: new Date(Date.now() + deadlineMs).toISOString() }));
const dirWith = (deadlineMs: number) => { const dir = mkdtempSync(join(tmpdir(), "drain-exit-")); arm(dir, deadlineMs); return dir; };
const mount = async (extra: Partial<React.ComponentProps<typeof App>> = {}) => {
  const s = mountScreen(<App db={db} userId={ME} {...extra} />, { columns: 100, rows: 30 });
  const end = Date.now() + 8000;
  while (!s.lastFrame().includes("j/k move") && Date.now() < end) await sleep(50);
  await sleep(100);
  return s;
};
const header = (s: ReturnType<typeof mountScreen>) => s.lastFrame().split("\n")[0];

test("a drain shows the countdown in the header on Home, then saves the cursor's post and exits with the version", async () => {
  const signals = new EventEmitter(); const onDrainExit = mock((_v: string) => {});
  const dir = mkdtempSync(join(tmpdir(), "drain-exit-"));
  const s = await mount({ drainSignals: signals, dataDir: dir, onDrainExit });
  await s.type("j");
  arm(dir, 1000);
  signals.emit("SIGUSR1");
  await sleep(150);
  expect(header(s)).toMatch(/Updating to 0\.17\.0 in 0:0[01]/);
  await sleep(1600);
  expect(onDrainExit).toHaveBeenCalledWith("0.17.0");
  expect(q.takeResumePost(db, ME)).toBe(ids[1]);
}, 15000);

test("a drain while in Settings saves no post", async () => {
  const signals = new EventEmitter(); const onDrainExit = mock((_v: string) => {});
  const dir = mkdtempSync(join(tmpdir(), "drain-exit-"));
  const s = await mount({ drainSignals: signals, dataDir: dir, onDrainExit });
  await s.type(",");
  expect(s.lastFrame()).toContain("Settings");
  arm(dir, -1000);
  signals.emit("SIGUSR1");
  await sleep(300);
  expect(onDrainExit).toHaveBeenCalledWith("0.17.0");
  expect(q.takeResumePost(db, ME)).toBeNull();
}, 15000);
