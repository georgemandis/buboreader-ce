import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { ReaderImportView, SERVICES } from "./reader-import-view";
import { ImportAuthError } from "../imports/errors";
import type { ReaderSource } from "../imports/reader";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const until = async (ok: () => boolean, ms = 3000) => { const end = Date.now() + ms; while (!ok() && Date.now() < end) await sleep(20); };
const fakeSource = (opts: { refuse?: boolean } = {}): ReaderSource & { check(): Promise<void> } => ({
  name: "Feedbin",
  check: async () => { if (opts.refuse) throw new ImportAuthError("Feedbin did not accept that email and password."); },
  subscriptions: async () => [{ url: "https://a.example/feed", title: "A", siteUrl: null, category: "Tech" }],
  starred: async () => [{ id: "1", url: "https://gone.example/p", title: "Old favourite", publishedAt: null, feedUrl: null, content: "", author: null }],
});
const fetcher = async () => ({ feed: { title: "A", siteUrl: null, items: [] }, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: null, status: 200, retryAfterSeconds: null }) as any;

test("the five services, each saying what it will ask for", async () => {
  const s = mountScreen(<ReaderImportView db={db} userId="u" onDone={() => {}} />, { columns: 110, rows: 30 });
  await sleep(40);
  for (const svc of SERVICES) expect(s.lastFrame()).toContain(svc.name);
  expect(s.lastFrame()).toContain("Never stored");
  await s.unmount();
});

test("Feedbin: email and a hidden password, then the summary; nothing typed in the password shows", async () => {
  const made: Record<string, string>[] = [];
  const s = mountScreen(<ReaderImportView db={db} userId="u" onDone={() => {}} makeSource={(_k, fields) => { made.push(fields); return fakeSource(); }} fetcher={fetcher} />, { columns: 110, rows: 30 });
  await sleep(40);
  await s.type("\r"); await sleep(40);                       // Feedbin is first
  expect(s.lastFrame()).toContain("Email");
  await s.type("me@example.com\r"); await sleep(30);
  await s.type("hunter2"); await sleep(30);
  expect(s.lastFrame()).not.toContain("hunter2");
  expect(s.lastFrame()).toContain("•••••••");
  await s.type("\r");
  await until(() => s.lastFrame().includes("From Feedbin"));
  expect(s.lastFrame()).toContain("1 in Imported stars");
  expect(made).toEqual([{ username: "me@example.com", password: "hunter2" }]);
  expect(q.getUserSubscriptions(db, "u").map(x => x.title)).toContain("A");
  await s.unmount();
});

test("a refused login says why, keeps the email, and clears the password", async () => {
  const s = mountScreen(<ReaderImportView db={db} userId="u" onDone={() => {}} makeSource={() => fakeSource({ refuse: true })} fetcher={fetcher} />, { columns: 110, rows: 30 });
  await sleep(40);
  await s.type("\r"); await s.type("me@example.com\r"); await s.type("wrong\r");
  await until(() => s.lastFrame().includes("did not accept"));
  expect(s.lastFrame()).toContain("Feedbin did not accept that email and password.");
  expect(s.lastFrame()).toContain("me@example.com");
  expect(s.lastFrame()).not.toContain("•••••");
  await s.unmount();
});

test("FreshRSS asks for the server's address first, and says which password", async () => {
  const s = mountScreen(<ReaderImportView db={db} userId="u" onDone={() => {}} />, { columns: 110, rows: 30 });
  await sleep(40);
  const at = SERVICES.findIndex(x => x.key === "freshrss");
  for (let i = 0; i < at; i++) await s.type("j");
  await s.type("\r"); await sleep(40);
  expect(s.lastFrame()).toContain("Server address");
  expect(s.lastFrame()).toContain("API password");
  await s.unmount();
});

test("Esc on the list goes back to Feeds", async () => {
  let done = 0;
  const s = mountScreen(<ReaderImportView db={db} userId="u" onDone={() => { done++; }} />, { columns: 110, rows: 30 });
  await sleep(40); await s.type("\x1b"); await sleep(30);
  expect(done).toBe(1);
  await s.unmount();
});
