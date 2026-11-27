import { Database } from "bun:sqlite";
import { prepareDatabase } from "./database";
import { existsSync, renameSync } from "fs";
import { dirname, join } from "path";
import { opsMigrations } from "./ops-schema";

// The second database file, next to bubo.db. Holds fetch history (runs,
// failures, state changes, report sends). Losing it costs history and
// nothing else, so a missing or unreadable file is set aside and recreated
// rather than stopping anything.

export function opsPathFor(dbPath: string): string {
  if (!dbPath || dbPath === ":memory:") return ":memory:";
  return join(dirname(dbPath), "ops.db");
}

export function openOpsDatabase(path: string): Database {
  const db = new Database(path);
  prepareDatabase(db, opsMigrations);
  return db;
}

const cache = new WeakMap<Database, Database>();

/** The ops database for this main database, opened once and cached. */
export function opsFor(db: Database): Database {
  const cached = cache.get(db);
  if (cached) return cached;
  const path = opsPathFor(db.filename);
  let ops: Database;
  try {
    ops = openOpsDatabase(path);
  } catch (err) {
    if (path === ":memory:" || !existsSync(path)) throw err;
    const aside = `${path}.corrupt-${Date.now()}`;
    renameSync(path, aside);
    for (const suffix of ["-wal", "-shm"]) { try { renameSync(path + suffix, aside + suffix); } catch {} }
    process.stderr.write(`ops.db could not be opened (${err instanceof Error ? err.message : String(err)}); moved to ${aside} and starting fresh\n`);
    ops = openOpsDatabase(path);
  }
  cache.set(db, ops);
  return ops;
}

export function closeOps(ops: Database): void {
  ops.close();
}
