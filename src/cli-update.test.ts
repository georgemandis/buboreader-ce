// `update` goes through recordFetchOutcome: disabled feeds and backing-off
// hosts are skipped, successes move last_success_at, failures leave rows.
import { test, expect, beforeEach, afterEach, afterAll } from "bun:test";
import { Database } from "bun:sqlite";
import { runCli } from "./cli";
import { openDatabase, closeDatabase } from "./db/database";
import { opsFor } from "./db/ops";
import * as q from "./db/queries";

const server = Bun.serve({ port: 0, fetch(req) {
  const p = new URL(req.url).pathname;
  if (p === "/ok") return new Response(`<rss version="2.0"><channel><title>T</title><item><title>a</title><guid>1</guid><link>https://x/1</link></item></channel></rss>`);
  return new Response("", { status: 500 });
} });
afterAll(() => server.stop(true));
const base = `http://127.0.0.1:${server.port}`;

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));

test("update skips disabled feeds and backing-off hosts and records outcomes through the helper", async () => {
  const live = q.addFeed(db, "u", `${base}/ok`, "Live", null);
  const disabled = q.addFeed(db, "u", `${base}/500`, "Dead", null);
  const backing = q.addFeed(db, "u", `${base}/500?b`, "Slow", null);
  db.run("UPDATE feeds SET fetch_state='disabled' WHERE id = ?", [disabled]);
  db.run("UPDATE feeds SET backoff_until = ? WHERE id = ?", [new Date(Date.now() + 3600_000).toISOString(), backing]);
  const out = await runCli(db, "u", ["update"]) as string;
  expect(out).toContain("1 feed");
  expect((db.query("SELECT last_success_at ls FROM feeds WHERE id = ?").get(live) as any).ls).not.toBeNull();
  expect(db.query("SELECT fetch_state s, last_fetched lf FROM feeds WHERE id = ?").get(disabled)).toEqual({ s: "disabled", lf: null });
  expect((db.query("SELECT last_fetched lf FROM feeds WHERE id = ?").get(backing) as any).lf).toBeNull();
  expect(opsFor(db).query("SELECT COUNT(*) c FROM fetch_failures").get()).toEqual({ c: 0 });
});

test("a failing feed in update leaves a fetch_failures row with source cli", async () => {
  q.addFeed(db, "u", `${base}/500`, "Flaky", null);
  const out = await runCli(db, "u", ["update"]) as string;
  expect(out).toContain("1 error");
  expect(opsFor(db).query("SELECT kind, source FROM fetch_failures").get()).toEqual({ kind: "server_error", source: "cli" });
});

test("update with nothing fetchable says so instead of fetching", async () => {
  const d = q.addFeed(db, "u", `${base}/500`, "Dead", null);
  db.run("UPDATE feeds SET fetch_state='disabled' WHERE id = ?", [d]);
  expect(await runCli(db, "u", ["update"])).toBe("No feeds to update right now: 1 disabled.");
});
