// Bubo Reader CE's worker, run as a subprocess against a local server.
// worker/fetch-feeds.ts as a subprocess against a local server: a run row,
// failures by kind, the stdout summary, and the metrics file.
import { test, expect, afterAll } from "bun:test";
import { mkdtempSync, readFileSync, existsSync } from "fs";
import { join, resolve } from "path";
import { tmpdir } from "os";
import { openDatabase, closeDatabase } from "../db/database";
import { opsFor } from "../db/ops";
import * as q from "../db/queries";

const WORKER = resolve(import.meta.dir, "../../worker/fetch-feeds.ts");
const server = Bun.serve({ port: 0, fetch(req) {
  const p = new URL(req.url).pathname;
  if (p === "/ok") return new Response(`<rss version="2.0"><channel><title>T</title><item><title>a</title><guid>1</guid><link>https://x/1</link></item></channel></rss>`);
  if (p === "/429") return new Response("", { status: 429, headers: { "Retry-After": "3600" } });
  return new Response("", { status: 404 });
} });
afterAll(() => server.stop(true));
const base = `http://127.0.0.1:${server.port}`;

test("a worker run records a run row, failures by kind, a stdout summary and the metrics file", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worker-"));
  const dbPath = join(dir, "bubo.db");
  let db = openDatabase(dbPath); q.ensureUser(db, "u");
  q.addFeed(db, "u", `${base}/ok`, "ok", null); q.addFeed(db, "u", `${base}/404`, "gone", null); q.addFeed(db, "u", `${base}/429`, "slow", null);
  closeDatabase(db);
  const p = Bun.spawn(["bun", WORKER, "--db", dbPath], { stdout: "pipe", stderr: "pipe", env: { ...process.env } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  expect(code).toBe(0);
  expect(out).toMatch(/fetch run: attempted=3 ok=1 304=0 failed=2 stalled=0 disabled=0 rate_limited_hosts=1 new_items=1 seconds=\d+/);
  expect(err).toContain("FAIL:"); expect(err).toContain("gone: HTTP 404");
  db = openDatabase(dbPath);
  const run = opsFor(db).query("SELECT attempted, failed, ok, new_items, finished_at, failed_by_kind FROM fetch_runs").get() as any;
  expect(run.attempted).toBe(3); expect(run.failed).toBe(2); expect(run.ok).toBe(1); expect(run.new_items).toBe(1); expect(run.finished_at).not.toBeNull();
  expect(JSON.parse(run.failed_by_kind)).toEqual({ gone: 1, rate_limited: 1 });
  expect(opsFor(db).query("SELECT COUNT(*) c FROM fetch_failures WHERE source = 'worker'").get()).toEqual({ c: 2 });
  expect(existsSync(join(dir, "fetch-metrics.prom"))).toBe(true);
  expect(readFileSync(join(dir, "fetch-metrics.prom"), "utf8")).toContain("bubo_fetch_run_failed 2");
  closeDatabase(db);
});

test("a stalled feed whose probe is due is fetched with source probe", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worker-"));
  const dbPath = join(dir, "bubo.db");
  let db = openDatabase(dbPath); q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", `${base}/404`, "gone", null);
  // Dates from today: a feed stalled long enough is disabled instead, so fixed dates would age out.
  const ago = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
  db.run("UPDATE feeds SET fetch_state='stalled', state_since=?, failing_since=?, fail_count=5, next_probe_after=? WHERE id = ?", [ago(5), ago(8), ago(4), f]);
  closeDatabase(db);
  const p = Bun.spawn(["bun", WORKER, "--db", dbPath], { stdout: "pipe", stderr: "pipe", env: { ...process.env } });
  const [out, code] = await Promise.all([new Response(p.stdout).text(), p.exited]);
  expect(code).toBe(0);
  expect(out).toContain("attempted=1");
  db = openDatabase(dbPath);
  expect(opsFor(db).query("SELECT source FROM fetch_failures").get()).toEqual({ source: "probe" });
  expect((db.query("SELECT fetch_state s, next_probe_after p FROM feeds WHERE id = ?").get(f) as any).s).toBe("stalled");
  closeDatabase(db);
});


test("an orphan feed with items does not end the run: it is pruned, the run finishes, the metrics file is written", async () => {
  const dir = mkdtempSync(join(tmpdir(), "worker-"));
  const dbPath = join(dir, "bubo.db");
  let db = openDatabase(dbPath); q.ensureUser(db, "u"); q.ensureUser(db, "v");
  q.addFeed(db, "u", `${base}/ok`, "ok", null);
  const orphan = q.addFeed(db, "v", `${base}/orphan`, "orphan", null);
  q.upsertFeedItems(db, orphan, [{ guid: "o1", title: "o1", link: "https://x/o1", content: "", summary: "", pubDate: new Date().toISOString(), author: "", imageUrl: null }]);
  const itemId = (db.query("SELECT id FROM feed_items WHERE feed_id = ?").get(orphan) as any).id;
  db.run("INSERT INTO user_item_state (user_id, item_id, read) VALUES ('v', ?, 1)", [itemId]);
  db.run("DELETE FROM subscriptions WHERE feed_id = ?", [orphan]);
  closeDatabase(db);
  const p = Bun.spawn(["bun", WORKER, "--db", dbPath], { stdout: "pipe", stderr: "pipe", env: { ...process.env } });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  expect(code).toBe(0);
  expect(err).not.toContain("FOREIGN KEY");
  expect(out).toContain("Removed 1 orphaned feeds");
  expect(out).toMatch(/fetch run: attempted=1 ok=1/);
  db = openDatabase(dbPath);
  expect((opsFor(db).query("SELECT finished_at f FROM fetch_runs").get() as any).f).not.toBeNull();
  expect(db.query("SELECT COUNT(*) c FROM feeds").get()).toEqual({ c: 1 });
  expect(existsSync(join(dir, "fetch-metrics.prom"))).toBe(true);
  closeDatabase(db);
});
