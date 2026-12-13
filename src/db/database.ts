import { runtime } from "../runtime";
import { Database } from "bun:sqlite";
import { mkdirSync } from "fs";
import { dirname } from "path";
import { migrations } from "./schema";

const OPENING_BUSY_TIMEOUT_MS = 5000;

export function openDatabase(dbPath: string): Database {
  mkdirSync(dirname(dbPath), { recursive: true });

  const db = new Database(dbPath);
  prepareDatabase(db, migrations, () => db.run("PRAGMA foreign_keys=ON"));
  return db;
}

type Migration = (db: Database) => void;

/**
 * Bring a freshly opened database file to the current schema, safely when
 * several processes do it at the same moment (the session hosts, on every
 * deploy). Shared by the main database and the history database.
 */
export function prepareDatabase(db: Database, steps: Migration[], beforeMigrating?: () => void, openingWaitMs = OPENING_BUSY_TIMEOUT_MS): void {
  // busy_timeout must come first: switching to WAL needs a lock, and when two
  // processes (e.g. concurrent billing-event webhooks) open the DB at the same
  // moment, the second fails immediately with SQLITE_BUSY ("database is
  // locked") unless a busy handler is already installed.
  // While opening, wait patiently whatever the process: another one may be
  // part-way through a migration, and nobody is reading yet.
  // A caller that cannot afford to (ops.db in a session host) gives a shorter wait.
  db.run(`PRAGMA busy_timeout=${Math.max(runtime.busyTimeoutMs, openingWaitMs)}`);
  switchToWal(db, openingWaitMs);
  beforeMigrating?.();

  db.run(`CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  const current = db.query("SELECT MAX(version) as v FROM schema_version").get() as { v: number | null };
  applyPendingMigrations(db, current?.v ?? 0, steps);

  db.run(`PRAGMA busy_timeout=${runtime.busyTimeoutMs}`);   // 5 s alone; 250 ms in a session host, where the wait is everyone's
  // The hosted server: fsync at checkpoints, not at every commit, so a write
  // does not hold the event loop on the disk. WAL mode stays consistent; a
  // power loss can roll back the last commits (Litestream's tips recommend it).
  // wal_autocheckpoint stays at SQLite's default: the server can run without
  // Litestream (no credentials, or between its restarts), and then nothing
  // else would checkpoint the WAL.
  if (runtime.syncNormal) db.run("PRAGMA synchronous=NORMAL");
}

// On a brand-new file, several processes switching to WAL at once collide, and
// SQLite reports that one straight away without consulting the busy timeout.
// So wait and try again. On a database already in WAL this is a no-op.
function switchToWal(db: Database, waitMs = OPENING_BUSY_TIMEOUT_MS): void {
  const deadline = Date.now() + waitMs;
  for (;;) {
    try {
      db.run("PRAGMA journal_mode=WAL");
      return;
    } catch (err) {
      const busy = (err as { code?: string }).code?.startsWith("SQLITE_BUSY") || /database is locked/.test(String((err as Error)?.message));
      if (!busy || Date.now() >= deadline) throw err;
      Bun.sleepSync(5 + Math.random() * 20);
    }
  }
}

export function applyPendingMigrations(db: Database, believedVersion: number, steps: Migration[] = migrations): void {
  // Several processes open the database at the same moment (the session
  // hosts, on every deploy), and each read the version before any of them had
  // migrated. So take the write lock first, then look again: whoever gets the
  // lock second finds the migration done and skips it.
  for (let i = believedVersion; i < steps.length; i++) {
    db.transaction(() => {
      const now = (db.query("SELECT MAX(version) as v FROM schema_version").get() as { v: number | null }).v ?? 0;
      if (now > i) return;
      steps[i](db);
      db.run("INSERT INTO schema_version (version) VALUES (?)", [i + 1]);
    }).immediate();
  }
}

// For tests: bring a raw database to schema version `n` without the newer
// migrations, so a migration can be exercised against seeded older data.
export function runMigrationsUpTo(db: Database, n: number): void {
  db.run("PRAGMA foreign_keys=ON");
  db.run(`CREATE TABLE IF NOT EXISTS schema_version (version INTEGER PRIMARY KEY, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP)`);
  for (let i = 0; i < n; i++) {
    migrations[i](db);
    db.run("INSERT INTO schema_version (version) VALUES (?)", [i + 1]);
  }
}

export function closeDatabase(db: Database): void {
  db.close();
}
