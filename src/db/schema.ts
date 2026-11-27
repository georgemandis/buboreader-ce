import { Database } from "bun:sqlite";

// Bubo Reader CE's database. CE starts from today's shape in one step; a
// change to a shared table in the hosted edition comes here as a new
// migration (the hosted repository's drift test fails until it does).
// Run through prepareDatabase (db/database.ts), which makes concurrent
// openers safe.

export function migration001(db: Database): void {
  db.run(`CREATE TABLE users (
      id TEXT PRIMARY KEY,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    , last_seen TIMESTAMP, session_count INTEGER DEFAULT 0, member_since TIMESTAMP, display_name TEXT, last_tui_at TIMESTAMP, last_version TEXT, resume_post_id INTEGER)`);
  db.run(`CREATE TABLE feeds (
      id INTEGER PRIMARY KEY,
      url TEXT UNIQUE NOT NULL,
      title TEXT,
      site_url TEXT,
      last_fetched TIMESTAMP,
      last_error TEXT,
      etag TEXT,
      last_modified TEXT
    , fetch_state TEXT NOT NULL DEFAULT 'live', state_since TEXT, failing_since TEXT, fail_count INTEGER NOT NULL DEFAULT 0, last_error_kind TEXT, last_success_at TEXT, next_probe_after TEXT, backoff_until TEXT, rate_limit_streak INTEGER NOT NULL DEFAULT 0, host TEXT)`);
  db.run(`CREATE TABLE subscriptions (
      id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      feed_id INTEGER NOT NULL REFERENCES feeds(id),
      category TEXT DEFAULT 'uncategorized',
      added_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, paused INTEGER DEFAULT 0,
      UNIQUE(user_id, feed_id)
    )`);
  db.run(`CREATE TABLE feed_items (
      id INTEGER PRIMARY KEY,
      feed_id INTEGER NOT NULL REFERENCES feeds(id),
      guid TEXT NOT NULL,
      title TEXT,
      link TEXT,
      content TEXT,
      summary TEXT,
      pub_date TIMESTAMP,
      author TEXT,
      image_url TEXT, content_md TEXT,
      UNIQUE(feed_id, guid)
    )`);
  db.run(`CREATE TABLE user_item_state (
      id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      item_id INTEGER NOT NULL REFERENCES feed_items(id),
      read INTEGER DEFAULT 0,
      starred INTEGER DEFAULT 0,
      read_at TIMESTAMP, starred_at TIMESTAMP, opened_at TIMESTAMP,
      UNIQUE(user_id, item_id)
    )`);
  db.run(`CREATE VIRTUAL TABLE feed_items_fts USING fts5(
      title, content,
      content=feed_items,
      content_rowid=id
    )`);
  db.run(`CREATE TABLE user_settings (
      user_id TEXT NOT NULL REFERENCES users(id),
      key TEXT NOT NULL,
      value TEXT NOT NULL,
      PRIMARY KEY (user_id, key)
    )`);
  db.run(`CREATE TABLE saved_filters (
      id INTEGER PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      query TEXT NOT NULL,
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, kind TEXT NOT NULL DEFAULT 'filter', position INTEGER,
      UNIQUE(user_id, name)
    )`);
  db.run(`CREATE TABLE settings_global (key TEXT PRIMARY KEY, value TEXT)`);
  db.run(`CREATE INDEX idx_uis_opened_at ON user_item_state(opened_at) WHERE opened_at IS NOT NULL`);
  db.run(`CREATE INDEX idx_uis_read_at ON user_item_state(read_at) WHERE read = 1`);
  db.run(`CREATE INDEX idx_uis_starred_at ON user_item_state(starred_at) WHERE starred = 1`);
  db.run(`CREATE INDEX idx_feeds_host ON feeds(host)`);
  db.run(`CREATE TRIGGER feed_items_ai AFTER INSERT ON feed_items BEGIN
      INSERT INTO feed_items_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
    END`);
  db.run(`CREATE TRIGGER feed_items_ad AFTER DELETE ON feed_items BEGIN
      INSERT INTO feed_items_fts(feed_items_fts, rowid, title, content) VALUES('delete', old.id, old.title, old.content);
    END`);
  db.run(`CREATE TRIGGER feed_items_au AFTER UPDATE ON feed_items BEGIN
      INSERT INTO feed_items_fts(feed_items_fts, rowid, title, content) VALUES('delete', old.id, old.title, old.content);
      INSERT INTO feed_items_fts(rowid, title, content) VALUES (new.id, new.title, new.content);
    END`);
}

export const migrations = [migration001];
