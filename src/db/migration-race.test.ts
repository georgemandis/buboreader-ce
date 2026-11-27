import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { mkdtempSync, rmSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { openDatabase, applyPendingMigrations } from "./database";
import { migrations } from "./schema";
import { opsMigrations } from "./ops-schema";

// Two session hosts start together on every deploy. Both read the schema
// version before either has migrated, so the slower one arrives believing a
// migration is still pending when it has already been applied.
test("a migration another process applied in the meantime is skipped, not run twice", () => {
  const db = openDatabase(":memory:");
  const stale = migrations.length - 1;
  expect(() => applyPendingMigrations(db, stale)).not.toThrow();
  const rows = db.query("SELECT COUNT(*) c, MAX(version) v FROM schema_version").get() as { c: number; v: number };
  expect(rows).toEqual({ c: migrations.length, v: migrations.length });
  db.close();
});

const openers = [
  { name: "the main database", file: "database.ts", fn: "openDatabase", count: migrations.length },
  { name: "the history database", file: "ops.ts", fn: "openOpsDatabase", count: opsMigrations.length },
];

for (const { name, file, fn, count } of openers) test(`several processes opening a new copy of ${name} at once all succeed`, async () => {
  const dir = mkdtempSync(join(tmpdir(), "bubo-race-"));
  const dbPath = join(dir, "race.db");
  const script = `import { ${fn} } from ${JSON.stringify(join(import.meta.dir, file))}; ${fn}(${JSON.stringify(dbPath)}).close();`;
  try {
    const procs = Array.from({ length: 6 }, () => Bun.spawn([process.execPath, "-e", script], { stdout: "ignore", stderr: "pipe" }));
    const results = await Promise.all(procs.map(async (p) => ({ code: await p.exited, err: await new Response(p.stderr).text() })));
    expect(results.filter((r) => r.code !== 0).map((r) => r.err.split("\n").find((l) => l.includes("Error")) ?? r.err.slice(-200))).toEqual([]);
    const db = new Database(dbPath, { readonly: true });
    expect((db.query("SELECT COUNT(*) c FROM schema_version").get() as { c: number }).c).toBe(count);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 30000);
