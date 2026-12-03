// A command that throws: the reader's mistake exits 1 (the server logs a
// refusal), anything unexpected exits 2 (the server logs an error).
import { test, expect } from "bun:test";
import { mkdtempSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { Database } from "bun:sqlite";
import { commandFailure } from "./command-exit";
import { NotPublicError } from "./net/guarded-fetch";
import { AuthenticatedFeedError } from "./feeds/authenticated";
import { ImportAuthError, ImportServiceError } from "./imports/errors";
import { openDatabase, closeDatabase } from "./db/database";

test("a plain Error is the reader's mistake: its message, status 1", () => {
  expect(commandFailure(new Error("No posts match the selection."))).toEqual({ line: "Error: No posts match the selection.\n", code: 1 });
});

test("the errors made for the reader to read stay at status 1", () => {
  for (const e of [new NotPublicError("http://10.0.0.1/"), new AuthenticatedFeedError("https://u:p@x.example/f"), new ImportAuthError("refused"), new ImportServiceError("unreachable")]) {
    expect(commandFailure(e)).toEqual({ line: `Error: ${e.message}\n`, code: 1 });
  }
});

test("anything else is unexpected: the same line, status 2", () => {
  expect(commandFailure(new TypeError("x is undefined"))).toEqual({ line: "Error: x is undefined\n", code: 2 });
  expect(commandFailure(new RangeError("too far")).code).toBe(2);
  class Sub extends Error {}
  expect(commandFailure(new Sub("sub")).code).toBe(2);
  expect(commandFailure("boom")).toEqual({ line: "Error: boom\n", code: 2 });
  expect(commandFailure(undefined)).toEqual({ line: "Error: undefined\n", code: 2 });
  const db = new Database(":memory:");
  let sqlite: unknown;
  try { db.run("SELECT * FROM nowhere"); } catch (e) { sqlite = e; }
  expect(commandFailure(sqlite).code).toBe(2);
});

// The entry point as the SSH server runs it: a process with a command after the flags.
const ENTRY = join(import.meta.dir, "tui.tsx");
const run = (db: string, ...args: string[]) => {
  const p = Bun.spawnSync(["bun", ENTRY, `--db=${db}`, "--", ...args], { stdout: "pipe", stderr: "pipe" });
  return { err: p.stderr.toString(), code: p.exitCode };
};

test("through the entry point: a reader's mistake exits 1, a fault exits 2", () => {
  const path = join(mkdtempSync(join(tmpdir(), "bubo-exit-")), "bubo.db");
  closeDatabase(openDatabase(path));
  expect(run(path, "html")).toEqual({ err: "Error: No posts match the selection.\n", code: 1 });
  const db = new Database(path);
  db.run("DROP TABLE subscriptions");
  db.close();
  expect(run(path, "html")).toEqual({ err: "Error: no such table: subscriptions\n", code: 2 });
});
