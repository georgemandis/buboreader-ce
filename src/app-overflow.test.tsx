import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "./db/database";
import * as q from "./db/queries";
import { App } from "./app";
import { mountScreen } from "./test/ink-harness";

// Every screen is clipped to the rows between the header and the footer: a
// tall body (many saved searches, a notice and a dialog) must
// never push "Bubo Reader" off the top of the terminal.
let db: Database;
beforeEach(() => {
  db = openDatabase(":memory:");
  q.ensureUser(db, "ReaderReaderReaderRe");
  for (let i = 0; i < 12; i++) q.saveFilter(db, "ReaderReaderReaderRe", `Filter ${i}`, `term${i}`);
  q.addFeed(db, "ReaderReaderReaderRe", "https://a.example/feed", "A feed", null);
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const frameFits = (frame: string, rows: number) => {
  const lines = frame.split("\n");
  expect(lines.length).toBeLessThanOrEqual(rows);
  expect(lines[0]).toContain("Bubo Reader");
  expect(lines[lines.length - 1]).toContain("Esc/u back");
};

test("the saved searches view with many filters, a notice and a dialog stays inside 24 rows", async () => {
  const s = mountScreen(<App db={db} userId="ReaderReaderReaderRe" notice="A new key opened this account. Settings → Keys to review." />, { columns: 72, rows: 24 });
  await sleep(1200);
  await s.type(","); await sleep(80);
  for (let i = 0; i < 20; i++) { if (/>\s+Saved searches/.test(s.lastFrame())) break; await s.type("j"); }
  await s.type("\r"); await sleep(80);
  await s.type("j"); await s.type("x");          // past the pinned Starred row
  const lines = s.lastFrame().split("\n");
  expect(lines.length).toBeLessThanOrEqual(24);
  expect(lines[0]).toContain("Bubo Reader");
  expect(s.lastFrame()).toContain("Delete saved search");
  await s.unmount();
});

test("the remove-feed dialog is a compact box inside the app frame, not a full-height one", async () => {
  const s = mountScreen(<App db={db} userId="ReaderReaderReaderRe" />, { columns: 80, rows: 30 });
  await sleep(1200);
  await s.type("F"); await sleep(80);
  await s.type("d");
  const f = s.lastFrame();
  expect(f).toContain("Remove \"A feed\"?");
  expect(f.split("\n").filter(l => l.includes("│")).length).toBeLessThanOrEqual(6);
  await s.unmount();
});
