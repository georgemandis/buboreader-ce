import { Database } from "bun:sqlite";

// ops.db: fetch history (runs, failures, state changes), next to the main
// database. Losing it costs history and nothing else.

export function opsMigration001(db: Database): void {
  db.run(`CREATE TABLE fetch_runs (
      id             INTEGER PRIMARY KEY,
      started_at     TEXT NOT NULL,
      finished_at    TEXT,                         -- NULL: the run died
      hosted         INTEGER NOT NULL,
      attempted      INTEGER DEFAULT 0,
      ok             INTEGER DEFAULT 0,
      not_modified   INTEGER DEFAULT 0,
      failed         INTEGER DEFAULT 0,
      new_items      INTEGER DEFAULT 0,
      stalled_now    INTEGER DEFAULT 0,            -- counts at the end of the run
      disabled_now   INTEGER DEFAULT 0,
      failed_by_kind TEXT DEFAULT '{}'             -- JSON {kind: n}
    )`);
  db.run(`CREATE TABLE fetch_failures (
      id      INTEGER PRIMARY KEY,
      feed_id INTEGER NOT NULL,
      host    TEXT NOT NULL,
      at      TEXT NOT NULL,
      kind    TEXT NOT NULL,
      message TEXT NOT NULL,                       -- raw error, 300 chars at most
      source  TEXT NOT NULL,                       -- worker | probe | nudge | add | update | cli | operator
      run_id  INTEGER                              -- NULL outside the worker
    )`);
  db.run(`CREATE TABLE fetch_events (
      id      INTEGER PRIMARY KEY,
      feed_id INTEGER NOT NULL,
      at      TEXT NOT NULL,
      event   TEXT NOT NULL,                       -- stalled | disabled | revived
      kind    TEXT,                                -- failure kind at the time; NULL for revived
      message TEXT,
      source  TEXT NOT NULL
    )`);
  db.run(`CREATE INDEX idx_fetch_runs_started ON fetch_runs(started_at)`);
  db.run(`CREATE INDEX idx_fetch_failures_at ON fetch_failures(at)`);
  db.run(`CREATE INDEX idx_fetch_failures_feed ON fetch_failures(feed_id, at)`);
  db.run(`CREATE INDEX idx_fetch_failures_host ON fetch_failures(host, at)`);
  db.run(`CREATE INDEX idx_fetch_events_at ON fetch_events(at)`);
}

export const opsMigrations = [opsMigration001];
