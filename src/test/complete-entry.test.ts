// complete-entry.ts (the binary that answers Tab completion) run as a process.
import { test, expect } from "bun:test";
import { mkdtempSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { runCli } from "../cli";

const ENTRY = resolve(import.meta.dir, "../complete-entry.ts");
const run = (db: string, ...args: string[]) => {
  const p = Bun.spawnSync(["bun", ENTRY, `--db=${db}`, ...args], { stdout: "pipe", stderr: "pipe" });
  return { out: p.stdout.toString(), err: p.stderr.toString(), code: p.exitCode };
};

test("it answers a Tab press exactly as the command line does, and runs nothing else", async () => {
  const path = join(mkdtempSync(join(tmpdir(), "bubo-complete-")), "bubo.db");
  let db = openDatabase(path);
  q.ensureUser(db, "u");
  q.addFeed(db, "u", "https://daringfireball.net/feeds/main", "Daring Fireball", "https://daringfireball.net");
  closeDatabase(db);
  const got = run(path, "--user-id=u", "--", "__complete", "posts", "--feed", "=");
  db = openDatabase(path);
  const want = await runCli(db, "u", ["__complete", "posts", "--feed", "="]);
  closeDatabase(db);
  expect(want).toBe("https://daringfireball.net/feeds/main\tDaring Fireball");
  expect(got).toEqual({ out: want + "\n", err: "", code: 0 });
  expect(run(path, "--user-id=u", "--", "list")).toEqual({ out: "", err: "", code: 0 });
});
