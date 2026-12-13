import { Database } from "bun:sqlite";
import { prepareDatabase } from "./database";
import { existsSync, renameSync } from "fs";
import { dirname, join } from "path";
import { opsMigrations } from "./ops-schema";
import { isBusyError } from "./busy";
import { runtime } from "../runtime";

// The second database file, next to bubo.db. Holds fetch history (runs,
// failures, state changes, report sends). Losing it costs history and
// nothing else, so a missing or unreadable file is set aside and recreated
// rather than stopping anything.

export function opsPathFor(dbPath: string): string {
  if (!dbPath || dbPath === ":memory:") return ":memory:";
  return join(dirname(dbPath), "ops.db");
}

/**
 * How long opening ops.db may wait on its lock in a session host, at each of
 * its two waits (the busy timeout, the switch to WAL): the whole host waits
 * with it, and the server's pings give up on a host after 10 s.
 */
export const HOST_OPS_OPENING_WAIT_MS = 500;

export function openOpsDatabase(path: string): Database {
  const db = new Database(path);
  try { prepareDatabase(db, opsMigrations, undefined, runtime.hostMode ? HOST_OPS_OPENING_WAIT_MS : undefined); }
  catch (err) { try { db.close(); } catch {} throw err; }
  return db;
}

/** Why ops.db would not open: "corrupt" (not a database, or damaged: set aside), "busy" (locked by another connection), or "other". */
export function opsOpenFailure(err: unknown): "corrupt" | "busy" | "other" {
  const code = String((err as { code?: unknown } | null)?.code ?? "");
  const message = String((err as Error | null)?.message ?? "");
  if (code.startsWith("SQLITE_NOTADB") || code.startsWith("SQLITE_CORRUPT") || /file is not a database|disk image is malformed/.test(message)) return "corrupt";
  if (isBusyError(err)) return "busy";
  return "other";
}

const cache = new WeakMap<Database, Database>();
/** In a session host: when the last open of ops.db failed, per main database. */
const failedAt = new WeakMap<Database, number>();
/** A failed open is not tried again in a session host for this long; `now` is a test seam. */
export const opsRetry = { afterMs: 60_000, now: (): number => Date.now() };

/**
 * The ops database for this main database, opened once and cached. Only a
 * file that is not a database, or is corrupt, is moved aside and started
 * fresh. Any other failure (above all a busy lock, which the open has already
 * waited out with its opening busy timeout) leaves the file where it is,
 * logs a line for that attempt and throws: the caller goes on without its log
 * line. The open is not cached, so it is tried again: by the next caller, or
 * in a session host not for a minute (opsRetry), since every start there
 * would otherwise wait on the lock again while the whole host waits.
 */
export function opsFor(db: Database): Database {
  const cached = cache.get(db);
  if (cached) return cached;
  const failed = failedAt.get(db);
  if (runtime.hostMode && failed !== undefined && opsRetry.now() - failed < opsRetry.afterMs) throw new Error("ops.db failed to open in the last minute; not tried again yet");
  const path = opsPathFor(db.filename);
  let ops: Database;
  try {
    ops = openOpsDatabase(path);
  } catch (err) {
    if (path === ":memory:" || !existsSync(path)) throw err;
    const why = opsOpenFailure(err);
    if (why !== "corrupt") {
      failedAt.set(db, opsRetry.now());
      process.stderr.write(`ops.db is ${why === "busy" ? "busy" : "unavailable"} (${err instanceof Error ? err.message : String(err)}); going on without the session log\n`);
      throw err;
    }
    const aside = `${path}.corrupt-${Date.now()}`;
    renameSync(path, aside);
    for (const suffix of ["-wal", "-shm"]) { try { renameSync(path + suffix, aside + suffix); } catch {} }
    process.stderr.write(`ops.db could not be opened (${err instanceof Error ? err.message : String(err)}); moved to ${aside} and starting fresh\n`);
    ops = openOpsDatabase(path);
  }
  failedAt.delete(db);
  cache.set(db, ops);
  return ops;
}

export function closeOps(ops: Database): void {
  ops.close();
}
