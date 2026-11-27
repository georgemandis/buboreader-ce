// Bringing feeds in from another reader: an OPML document, from stdin or
// from a URL. The feeds are fetched straight away, so the first screen a new
// member sees has posts on it.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { generateOpml } from "./opml";
import { importOpml, fetchOpml, importSummary } from "./import";
import { runCli } from "../cli";
import { LOCAL_CONTEXT } from "../edition/context";

let db: Database; let server: ReturnType<typeof Bun.serve>; let base: string; let hits: string[];
const rss = (title: string, n: number) => `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title>${Array.from({ length: n }, (_, i) => `<item><title>${title} ${i}</title><guid>${title}-${i}</guid><link>https://x/${title}/${i}</link></item>`).join("")}</channel></rss>`;
const opml = (urls: string[]) => generateOpml(urls.map((url, i) => ({ url, title: `Feed ${i}`, siteUrl: null, category: i === 0 ? "tech" : "uncategorized" })));
beforeEach(() => {
  db = openDatabase(":memory:"); q.ensureUser(db, "u"); hits = [];
  server = Bun.serve({ port: 0, async fetch(req) {
    const path = new URL(req.url).pathname; hits.push(path);
    if (path === "/a.xml") return new Response(rss("Alpha", 3), { headers: { "Content-Type": "application/rss+xml" } });
    if (path === "/b.xml") return new Response(rss("Beta", 2), { headers: { "Content-Type": "application/rss+xml" } });
    if (path === "/gone.xml") return new Response("no", { status: 404 });
    if (path === "/slow.xml") { await Bun.sleep(400); return new Response(rss("Slow", 1)); }
    if (path === "/subs.opml") return new Response(opml([`${base}/a.xml`, `${base}/b.xml`]), { headers: { "Content-Type": "text/x-opml" } });
    if (path === "/page.html") return new Response("<html><body>hello</body></html>", { headers: { "Content-Type": "text/html" } });
    if (path === "/huge.opml") return new Response("<opml>" + "x".repeat(6 * 1024 * 1024));
    return new Response("?", { status: 404 });
  } });
  base = `http://localhost:${server.port}`;
});
afterEach(() => { server.stop(true); closeDatabase(db); });
const posts = () => (db.query("SELECT COUNT(*) c FROM feed_items").get() as { c: number }).c;

test("an import adds the feeds with their categories and fetches them at once", async () => {
  const r = await importOpml(db, "u", opml([`${base}/a.xml`, `${base}/b.xml`]), LOCAL_CONTEXT);
  expect(r).toMatchObject({ imported: 2, fetched: 2, failed: 0, pending: 0, newPosts: 5, skippedAtCap: 0, locked: [] });
  expect(posts()).toBe(5);
  const subs = q.getUserSubscriptions(db, "u");
  expect(subs.map(s => s.category).sort()).toEqual(["tech", "uncategorized"]);
  expect((db.query("SELECT COUNT(*) c FROM feeds WHERE last_fetched IS NOT NULL").get() as any).c).toBe(2);
  expect(importSummary(r)).toBe("Imported 2 feeds. Fetched 2: 5 new posts.");
});

test("a feed that fails is still imported, and said to be retried; feeds already followed are not fetched again", async () => {
  q.addFeed(db, "u", `${base}/a.xml`, "Alpha", null);
  hits = [];
  const r = await importOpml(db, "u", opml([`${base}/a.xml`, `${base}/b.xml`, `${base}/gone.xml`]), LOCAL_CONTEXT);
  expect(r).toMatchObject({ imported: 2, fetched: 1, failed: 1, newPosts: 2 });
  expect(hits.sort()).toEqual(["/b.xml", "/gone.xml"]);
  expect(importSummary(r)).toBe("Imported 2 feeds. Fetched 1 of 2: 2 new posts. 1 could not be fetched just now; the next scheduled run tries again.");
  expect(q.getUserSubscriptions(db, "u")).toHaveLength(3);
});

test("the fetch has a time budget: what is left over is picked up by the next scheduled run", async () => {
  // Three slow feeds, one at a time, and a budget shorter than one of them: the first finishes, the other two wait for the worker.
  const r = await importOpml(db, "u", opml([`${base}/slow.xml?1`, `${base}/slow.xml?2`, `${base}/slow.xml?3`]), LOCAL_CONTEXT, { budgetMs: 150, concurrency: 1 });
  expect(r).toMatchObject({ imported: 3, fetched: 1, pending: 2 });
  expect(importSummary(r)).toContain("still to fetch; the next scheduled run picks them up.");
});

test("nothing new means nothing is fetched", async () => {
  q.addFeed(db, "u", `${base}/a.xml`, "Alpha", null); hits = [];
  const r = await importOpml(db, "u", opml([`${base}/a.xml`]), LOCAL_CONTEXT);
  expect(importSummary(r)).toBe("Imported 0 feeds. You already follow everything in that file.");
  expect(hits).toEqual([]);
  expect(importSummary(await importOpml(db, "u", "<opml><body></body></opml>", LOCAL_CONTEXT))).toBe("No feeds found in OPML.");
});

test("an OPML document can be fetched from a URL, with the reasons it might not be", async () => {
  expect(await fetchOpml(`${base}/subs.opml`)).toContain("<opml");
  await expect(fetchOpml(`${base}/page.html`)).rejects.toThrow("That address did not return an OPML file.");
  await expect(fetchOpml(`${base}/missing.opml`)).rejects.toThrow("Could not fetch that address (HTTP 404).");
  await expect(fetchOpml(`${base}/huge.opml`)).rejects.toThrow("That file is too large to be an OPML export.");
  await expect(fetchOpml("https://alice:s3cret@example.com/subs.opml")).rejects.toThrow("https://***@example.com/subs.opml: Bubo doesn't support password-protected feeds yet.");
  await expect(fetchOpml("ftp://example.com/subs.opml")).rejects.toThrow("An OPML address starts with http:// or https://.");
});

test("import <url> imports from that address; with no address it reads stdin as before", async () => {
  expect(await runCli(db, "u", ["import", `${base}/subs.opml`])).toBe("Imported 2 feeds. Fetched 2: 5 new posts.");
  expect(posts()).toBe(5);
  expect(await runCli(db, "u", ["import", `${base}/page.html`])).toBe("That address did not return an OPML file.");
  closeDatabase(db); db = openDatabase(":memory:"); q.ensureUser(db, "u");
  expect(await runCli(db, "u", ["import"], opml([`${base}/a.xml`]))).toBe("Imported 1 feed. Fetched 1: 3 new posts.");
  expect(await runCli(db, "u", ["import"], undefined)).toBe("No OPML data received. Pipe OPML to stdin, or give an address: import <url>");
});

test("password-protected feeds are left out and reported after the fetch line", async () => {
  const out = await runCli(db, "u", ["import"], opml([`${base}/a.xml`, "https://alice:s3cret@private.example/feed"]));
  expect(out.split("\n")).toEqual([
    "Imported 1 feed. Fetched 1: 3 new posts.",
    "Not imported (1): Bubo doesn't support password-protected feeds yet.",
    "  https://***@private.example/feed",
  ]);
});
