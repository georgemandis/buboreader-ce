import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { LOCAL_CONTEXT } from "../edition/context";
import { importFromReader, readerImportSummary, STAR_LIMIT, type ReaderSource, type ImportedStar } from "./reader";
import { IMPORTED_STARS } from "./stars-place";
import type { FetchResult } from "../feeds/fetcher";

// Another reader's subscriptions and stars, brought over in one go. The source
// is a fake here; each real service has its own client (imports/*.ts).
let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));

const feedOf = (title: string, items: { guid: string; link: string; title: string }[]): FetchResult => ({
  feed: { title, siteUrl: null, items: items.map(i => ({ ...i, content: "<p>body</p>", summary: "", pubDate: "2026-11-20T00:00:00.000Z", author: null, imageUrl: null })) } as any,
  etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: null, status: 200, retryAfterSeconds: null,
});
const star = (s: Partial<ImportedStar> & { url: string }): ImportedStar => ({ id: s.url, title: "t", publishedAt: "2020-01-01T00:00:00.000Z", feedUrl: null, content: "<p>kept</p>", author: null, ...s });

const source = (stars: ImportedStar[]): ReaderSource => ({
  name: "Fakebin",
  subscriptions: async () => [
    { url: "https://a.example/feed", title: "A", siteUrl: "https://a.example", category: "Tech" },
    { url: "https://b.example/feed", title: "B", siteUrl: null, category: null },
  ],
  starred: async () => stars,
});
const fetcher = async (url: string) => (url.startsWith("https://a.") ? feedOf("A", [{ guid: "a-1", link: "https://a.example/1", title: "Recent A" }]) : feedOf("B", []));
const starredTitles = (feedTitle?: string) => q.getUserPostList(db, "u", { filter: "starred" }).filter(p => !feedTitle || p.feedTitle === feedTitle).map(p => p.title).sort();

test("feeds come across with their folders, and are fetched", async () => {
  const r = await importFromReader(db, "u", source([]), LOCAL_CONTEXT, { fetcher });
  expect(r.feeds.imported).toBe(2);
  expect(q.getUserSubscriptions(db, "u").map(s => [s.url, s.category]).sort()).toEqual([["https://a.example/feed", "Tech"], ["https://b.example/feed", "uncategorized"]]);
  expect(q.getUserPostList(db, "u", { filter: "unread" }).map(p => p.title)).toEqual(["Recent A"]);
});

test("a star on a post the feed still has stars that post; an older one is added to its feed, read", async () => {
  const r = await importFromReader(db, "u", source([
    star({ url: "https://a.example/1", title: "Recent A", feedUrl: "https://a.example/feed" }),
    star({ url: "https://a.example/old", title: "Old A", feedUrl: "https://a.example/feed" }),
  ]), LOCAL_CONTEXT, { fetcher });
  expect(r.stars).toMatchObject({ total: 2, inFeeds: 2, inImportedStars: 0 });
  expect(starredTitles("A")).toEqual(["Old A", "Recent A"]);
  expect(q.getUserPostList(db, "u", { filter: "unread" }).map(p => p.title)).toEqual([]);   // nothing from the past turns up as new
  expect((db.query("SELECT COUNT(*) c FROM feed_items WHERE link = 'https://a.example/1'").get() as { c: number }).c).toBe(1);   // no duplicate
});

test("stars whose feed this reader does not follow go to Imported stars, with their content", async () => {
  const r = await importFromReader(db, "u", source([star({ url: "https://gone.example/post", title: "From a feed long gone", feedUrl: "https://gone.example/feed" }), star({ url: "https://x.example/p", title: "No feed at all" })]), LOCAL_CONTEXT, { fetcher });
  expect(r.stars).toMatchObject({ total: 2, inFeeds: 0, inImportedStars: 2 });
  expect(starredTitles(IMPORTED_STARS)).toEqual(["From a feed long gone", "No feed at all"]);
  const item = db.query("SELECT content, pub_date FROM feed_items WHERE link = 'https://gone.example/post'").get() as { content: string; pub_date: string };
  expect(item).toEqual({ content: "<p>kept</p>", pub_date: "2020-01-01T00:00:00.000Z" });
});

test("running it again changes nothing", async () => {
  const stars = [star({ url: "https://a.example/old", feedUrl: "https://a.example/feed" }), star({ url: "https://gone.example/p" })];
  await importFromReader(db, "u", source(stars), LOCAL_CONTEXT, { fetcher });
  const before = (db.query("SELECT COUNT(*) c FROM feed_items").get() as { c: number }).c;
  const again = await importFromReader(db, "u", source(stars), LOCAL_CONTEXT, { fetcher });
  expect(again.feeds.imported).toBe(0);
  expect(again.stars).toMatchObject({ total: 2, already: 2 });
  expect((db.query("SELECT COUNT(*) c FROM feed_items").get() as { c: number }).c).toBe(before);
});

test("at most STAR_LIMIT stars, and the summary says so", async () => {
  const many = Array.from({ length: 5 }, (_, i) => star({ url: `https://x.example/${i}` }));
  const r = await importFromReader(db, "u", source(many), LOCAL_CONTEXT, { fetcher, starLimit: 3 });
  expect(r.stars).toMatchObject({ total: 3, capped: true });
  expect(readerImportSummary(r)).toContain("first 3");
  expect(STAR_LIMIT).toBe(10_000);
});

test("the summary in words", async () => {
  const r = await importFromReader(db, "u", source([star({ url: "https://a.example/1", feedUrl: "https://a.example/feed" }), star({ url: "https://gone.example/p" })]), LOCAL_CONTEXT, { fetcher });
  expect(readerImportSummary(r)).toBe("From Fakebin: imported 2 feeds. Fetched 2: 1 new post.\n2 stars: 1 in its feed, 1 in Imported stars.");
});

test("run again, the summary says the feeds are already followed (there is no file to speak of)", async () => {
  const src = source([star({ url: "https://a.example/1", feedUrl: "https://a.example/feed" })]);
  await importFromReader(db, "u", src, LOCAL_CONTEXT, { fetcher });
  const again = await importFromReader(db, "u", src, LOCAL_CONTEXT, { fetcher });
  expect(readerImportSummary(again)).toBe("From Fakebin: you already follow all 2 feeds.\n1 star: 1 already starred here.");
});
