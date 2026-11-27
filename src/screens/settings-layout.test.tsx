import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { readReadingLayout, toggleReadingLayout } from "../app-settings";
import { SettingsScreen } from "./settings";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));

test("reading layout defaults to panes and toggles", () => {
  expect(readReadingLayout(db, "u")).toBe("panes");
  expect(toggleReadingLayout(db, "u")).toBe("focus");
  expect(readReadingLayout(db, "u")).toBe("focus");
  expect(q.getUserSetting(db, "u", "reading_layout")).toBe("focus");
});
test("Settings row shows and toggles the layout", async () => {
  let layout = "panes";
  const s = mountScreen(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} readingLayout={layout as any} onToggleReadingLayout={() => { layout = toggleReadingLayout(db, "u"); }} />, { columns: 120, rows: 40 });
  expect(s.lastFrame()).toContain("Layout: two panes");
  for (let i = 0; i < 12; i++) { if (/>\s+Layout/.test(s.lastFrame())) break; await s.type("j"); }
  await s.type("\r");
  expect(layout).toBe("focus");
  await s.unmount();
});
