import { describe, it, expect, beforeEach, afterEach } from "bun:test";
import { openDatabase, closeDatabase } from "./database";
import { Database } from "bun:sqlite";
import { unlinkSync } from "fs";
import { migrations } from "./schema";

const TEST_DB = "/tmp/bubo-test.db";

describe("database", () => {
  let db: Database;

  beforeEach(() => {
    db = openDatabase(TEST_DB);
  });

  afterEach(() => {
    closeDatabase(db);
    try { unlinkSync(TEST_DB); } catch {}
    try { unlinkSync(TEST_DB + "-wal"); } catch {}
    try { unlinkSync(TEST_DB + "-shm"); } catch {}
  });

  it("creates all tables on first open", () => {
    const tables = db.query(
      "SELECT name FROM sqlite_master WHERE type='table' ORDER BY name"
    ).all() as { name: string }[];
    const names = tables.map(t => t.name);
    expect(names).toContain("users");
    expect(names).toContain("feeds");
    expect(names).toContain("subscriptions");
    expect(names).toContain("feed_items");
    expect(names).toContain("user_item_state");
    expect(names).toContain("schema_version");
  });

  it("enables WAL mode", () => {
    const result = db.query("PRAGMA journal_mode").get() as { journal_mode: string };
    expect(result.journal_mode).toBe("wal");
  });

  it("is idempotent on second open", () => {
    closeDatabase(db);
    const db2 = openDatabase(TEST_DB);
    const version = db2.query("SELECT MAX(version) as v FROM schema_version").get() as { v: number };
    expect(version.v).toBe(migrations.length);
    closeDatabase(db2);
  });
});
