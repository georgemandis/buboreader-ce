// Settings → Update feeds now: a rejected update is reported, not fatal.
import { test, expect } from "bun:test";
import React from "react";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SettingsScreen } from "./settings";
import { mountScreen } from "../test/ink-harness";
import { LOCAL_CONTEXT } from "../edition/context";

test("a failing update shows the reason and returns to the menu instead of crashing", async () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const s = mountScreen(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => { throw new Error("database is locked"); }} ctx={LOCAL_CONTEXT} />, { columns: 100, rows: 30 });
  const frame = s.lastFrame();
  const row = frame.split("\n").findIndex(l => /Update feeds now|Update/.test(l));
  expect(row).toBeGreaterThanOrEqual(0);
  // walk the menu cursor to the update row and press Enter
  for (let i = 0; i < 12 && !/Update feeds/.test(s.lastFrame().split("\n").find(l => l.includes(">")) ?? ""); i++) await s.type("j");
  await s.type("\r"); await new Promise(r => setTimeout(r, 80));
  expect(s.lastFrame()).toContain("Update failed: database is locked");
  await s.unmount(); closeDatabase(db);
});
