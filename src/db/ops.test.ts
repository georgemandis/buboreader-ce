// ops.db: the second database file for fetch history. Never fatal when
// missing or corrupt; its own migrations; opened per main database.
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync, readdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { openDatabase, closeDatabase } from "./database";
import { Database } from "bun:sqlite";
import { opsMigrations } from "./ops-schema";
import { opsPathFor, openOpsDatabase, opsFor, closeOps } from "./ops";

test("opsPathFor sits next to bubo.db and is :memory: for :memory:", () => {
  expect(opsPathFor("/data/db/bubo.db")).toBe("/data/db/ops.db");
  expect(opsPathFor(":memory:")).toBe(":memory:");
  expect(opsPathFor("")).toBe(":memory:");
});

test("openOpsDatabase creates the fetch-history tables at the latest version", () => {
  const ops = openOpsDatabase(":memory:");
  const names = ops.query("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r: any) => r.name);
  expect(names).toEqual(expect.arrayContaining(["fetch_runs", "fetch_failures", "fetch_events", "schema_version"]));
  expect((ops.query("SELECT MAX(version) v FROM schema_version").get() as any).v).toBe(opsMigrations.length);
  closeOps(ops);
});

test("opsFor caches per main database and uses :memory: for a :memory: main", () => {
  const db = openDatabase(":memory:");
  expect(opsFor(db)).toBe(opsFor(db));
  expect(opsFor(db).filename === "" || opsFor(db).filename === ":memory:").toBe(true);
  closeDatabase(db);
});

test("a corrupt ops.db is set aside and recreated", () => {
  const dir = mkdtempSync(join(tmpdir(), "ops-"));
  const main = join(dir, "bubo.db");
  writeFileSync(join(dir, "ops.db"), "this is not a database at all, not even close, nope nope nope, definitely not sqlite");
  const db = openDatabase(main);
  const ops = opsFor(db);
  expect(ops.query("SELECT COUNT(*) c FROM fetch_runs").get()).toEqual({ c: 0 });
  expect(readdirSync(dir).some(f => f.startsWith("ops.db.corrupt-"))).toBe(true);
  closeDatabase(db);
});

test("the fetch-state migration adds the columns with live defaults", () => {
  const db = openDatabase(":memory:");
  db.run("INSERT INTO feeds (url, title) VALUES ('https://Example.com/f', 'x')");
  const row = db.query("SELECT fetch_state, fail_count, rate_limit_streak, host, backoff_until, next_probe_after FROM feeds").get() as any;
  expect(row).toEqual({ fetch_state: "live", fail_count: 0, rate_limit_streak: 0, host: null, backoff_until: null, next_probe_after: null });
  closeDatabase(db);
});

