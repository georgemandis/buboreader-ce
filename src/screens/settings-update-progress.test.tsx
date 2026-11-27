// Settings → Update feeds now shows progress as feeds come back, then a summary.
import { test, expect } from "bun:test";
import React from "react";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SettingsScreen } from "./settings";
import { mountScreen } from "../test/ink-harness";
import { LOCAL_CONTEXT } from "../edition/context";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const goToUpdate = async (s: any) => { for (let i = 0; i < 16 && !/Update feeds/.test(s.lastFrame().split("\n").find((l: string) => l.includes(">")) ?? ""); i++) await s.type("j"); await s.type("\r"); };

test("the update view counts feeds as they finish, names the one in hand, and ends with a summary", async () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  let report: any; let finish: any;
  const onUpdate = (onProgress?: (p: any) => void) => { report = onProgress; return new Promise<any>(res => { finish = res; }); };
  const s = mountScreen(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={onUpdate} ctx={LOCAL_CONTEXT} />, { columns: 100, rows: 30 });
  await goToUpdate(s); await sleep(40);
  expect(s.lastFrame()).toContain("Updating feeds");
  report({ done: 0, total: 140, failed: 0, url: null }); await sleep(40);
  expect(s.lastFrame()).toContain("0 of 140");
  report({ done: 37, total: 140, failed: 2, url: "https://daringfireball.net/feeds/main" }); await sleep(40);
  const f = s.lastFrame();
  expect(f).toContain("37 of 140"); expect(f).toContain("2 failed"); expect(f).toContain("daringfireball.net");
  expect(f).toMatch(/[█▓#=]+/);
  report({ done: 140, total: 140, failed: 2, url: null, saving: true }); await sleep(40);
  expect(s.lastFrame()).toContain("Saving");
  finish({ total: 140, updated: 12, newItems: 48, failed: 2, skipped: 3 }); await sleep(60);
  expect(s.lastFrame()).toContain("Done. 12 feeds had news, 48 new items, 2 failed, 3 waiting (stalled, disabled or rate-limited).");
  await s.unmount(); closeDatabase(db);
});

test("nothing to fetch says so; a void result still says Done", async () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const s = mountScreen(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => ({ total: 0, updated: 0, newItems: 0, failed: 0, skipped: 0 })} ctx={LOCAL_CONTEXT} />, { columns: 100, rows: 30 });
  await goToUpdate(s); await sleep(60);
  expect(s.lastFrame()).toContain("No feeds to update.");
  await s.unmount();
  const t = mountScreen(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} ctx={LOCAL_CONTEXT} />, { columns: 100, rows: 30 });
  await goToUpdate(t); await sleep(60);
  expect(t.lastFrame()).toContain("Done.");
  await t.unmount(); closeDatabase(db);
});
