import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { SettingsScreen } from "./settings";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));
const mount = () => mountScreen(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} />, { columns: 120, rows: 40 });
const toNameRow = async (s: any) => { for (let i = 0; i < 12; i++) { if (/>\s+Your name/.test(s.lastFrame())) return; await s.type("j"); } };

test("Your name row: Enter edits, Enter saves, stripped and shown", async () => {
  const s = mount();
  expect(s.lastFrame()).toContain("Your name: not set");
  await toNameRow(s);
  await s.type("\r");
  await s.type("George \x1b[31mM\r");
  expect(s.lastFrame()).toContain("Your name: George M");
  expect(q.getDisplayName(db, "u")).toBe("George M");
  await s.unmount();
});
test("Esc cancels the edit without saving; an empty name clears", async () => {
  q.setDisplayName(db, "u", "Old");
  const s = mount();
  await toNameRow(s);
  await s.type("\r"); await s.type("New"); await s.type("\x1b");
  expect(q.getDisplayName(db, "u")).toBe("Old");
  expect(s.lastFrame()).toContain("Your name: Old");
  await s.type("\r"); await s.type("\x7f\x7f\x7f\r");
  expect(q.getDisplayName(db, "u")).toBeNull();
  expect(s.lastFrame()).toContain("Your name: not set");
  await s.unmount();
});
