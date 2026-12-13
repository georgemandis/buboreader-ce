// ops.db: the second database file for fetch history. Never fatal when
// missing or corrupt; its own migrations; opened per main database.
import { test, expect, spyOn } from "bun:test";
import { mkdtempSync, writeFileSync, readdirSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { openDatabase, closeDatabase } from "./database";
import { Database } from "bun:sqlite";
import { opsMigrations } from "./ops-schema";
import { opsPathFor, openOpsDatabase, opsFor, closeOps, opsOpenFailure, opsRetry, HOST_OPS_OPENING_WAIT_MS } from "./ops";
import { enterHostMode, resetRuntime } from "../runtime";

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


test("a busy ops.db is not moved aside: opening it fails this once, and the next try works", () => {
  const dir = mkdtempSync(join(tmpdir(), "ops-busy-"));
  const opsPath = join(dir, "ops.db");
  // An ops.db still in rollback-journal mode, with another connection holding
  // an exclusive lock: opening it (switching to WAL) can only fail busy.
  const holder = new Database(opsPath);
  holder.run("PRAGMA journal_mode=DELETE");
  holder.run("CREATE TABLE held (x)");
  holder.run("BEGIN EXCLUSIVE");
  holder.run("INSERT INTO held VALUES (1)");
  const db = openDatabase(join(dir, "bubo.db"));
  const lines: string[] = [];
  const err = spyOn(process.stderr, "write").mockImplementation((s: any) => { lines.push(String(s)); return true; });
  try { expect(() => opsFor(db)).toThrow(); }
  finally { err.mockRestore(); }
  expect(readdirSync(dir).filter(f => f.includes("corrupt"))).toEqual([]);
  expect(lines.join("")).toMatch(/ops\.db is busy/);
  expect(lines.join("")).not.toMatch(/moved to/);

  holder.run("COMMIT");
  holder.close();
  expect(() => opsFor(db)).not.toThrow();   // not cached as failed: tried again, and it works
  closeDatabase(db);
}, 20000);

test("only a file that is not a database, or is corrupt, counts as one to move aside", () => {
  const e = (code: string, message: string) => Object.assign(new Error(message), { code });
  expect(opsOpenFailure(e("SQLITE_NOTADB", "file is not a database"))).toBe("corrupt");
  expect(opsOpenFailure(e("SQLITE_CORRUPT", "database disk image is malformed"))).toBe("corrupt");
  expect(opsOpenFailure(e("SQLITE_BUSY", "database is locked"))).toBe("busy");
  expect(opsOpenFailure(e("SQLITE_BUSY_SNAPSHOT", "database is locked"))).toBe("busy");
  expect(opsOpenFailure(e("SQLITE_IOERR", "disk I/O error"))).toBe("other");
  expect(opsOpenFailure(e("SQLITE_CANTOPEN", "unable to open database file"))).toBe("other");
});

// In a session host every start would otherwise open a busy ops.db again,
// each time waiting on its lock while every reader waits on the host (and the
// server's pings give up on a host after 10 s). So a failed open is
// remembered for a minute and skipped, and the open's own waits are short there.
test("in a session host a busy ops.db is tried once quickly, not again within a minute, and again after", () => {
  expect(HOST_OPS_OPENING_WAIT_MS).toBe(500);
  const dir = mkdtempSync(join(tmpdir(), "ops-host-"));
  const holder = new Database(join(dir, "ops.db"));
  holder.run("PRAGMA journal_mode=DELETE");
  holder.run("CREATE TABLE held (x)");
  holder.run("BEGIN EXCLUSIVE");
  holder.run("INSERT INTO held VALUES (1)");
  const db = openDatabase(join(dir, "bubo.db"));
  enterHostMode();
  let clock = 1_000_000;
  const savedNow = opsRetry.now;
  opsRetry.now = () => clock;
  const lines: string[] = [];
  const err = spyOn(process.stderr, "write").mockImplementation((s: any) => { lines.push(String(s)); return true; });
  try {
    const t0 = Date.now();
    expect(() => opsFor(db)).toThrow();
    expect(Date.now() - t0).toBeLessThan(2500);          // one short attempt, well inside the server's ping limit
    expect(lines.filter(l => l.includes("ops.db is busy")).length).toBe(1);

    holder.run("COMMIT");                                // free now, but the failure is remembered
    const t1 = Date.now();
    clock += 59_000;
    expect(() => opsFor(db)).toThrow(/not tried again yet/);
    expect(Date.now() - t1).toBeLessThan(100);           // not opened again
    expect(lines.filter(l => l.includes("ops.db")).length).toBe(1);

    clock += 2_000;                                      // a minute has gone: tried again, and it works
    expect(() => opsFor(db)).not.toThrow();
  } finally {
    err.mockRestore(); opsRetry.now = savedNow; holder.close(); closeDatabase(db); resetRuntime();
  }
}, 30000);
