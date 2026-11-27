// Search speaks the same operator language as the / filter. Plain words go to
// the full-text index (supporters) or the titles (free); operators narrow.
import { test, expect, beforeEach, afterEach } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { runSearch } from "./run";

let db: Database;
const item = (guid: string, title: string, content: string, pubDate: string) => ({ guid, title, link: `https://x/${guid}`, content: `<p>${content}</p>`, summary: "", pubDate, author: "", imageUrl: null });
beforeEach(() => {
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const k = q.addFeed(db, "u", "https://kottke.org/feed", "kottke.org", null, "culture");
  const d = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", null, "tech");
  q.upsertFeedItems(db, k, [item("k1", "Star Wars agents", "the force and an apple", "2026-11-03"), item("k2", "A quiet walk", "nothing about space", "2026-11-02")]);
  q.upsertFeedItems(db, d, [item("d1", "Agents everywhere", "apple ships agents", "2026-11-04"), item("d2", "Star charts", "maps of the star wars galaxy far away", "2026-11-01")]);
  const id = (g: string) => (db.query("SELECT id FROM feed_items WHERE guid = ?").get(g) as any).id;
  q.setRead(db, "u", id("k1"), true);
  q.setStarred(db, "u", id("d2"), true);
});
afterEach(() => closeDatabase(db));
const titles = (query: string, fullText = true) => runSearch(db, "u", query, { fullText }).map(p => p.title).sort();

test("plain words and phrases search the full text", () => {
  expect(titles("agents")).toEqual(["Agents everywhere", "Star Wars agents"]);
  expect(titles('"star wars"')).toEqual(["Star Wars agents", "Star charts"]);
  expect(titles("galaxy")).toEqual(["Star charts"]);
});
test("operators narrow a search", () => {
  expect(titles("agents feed:kottke")).toEqual(["Star Wars agents"]);
  expect(titles("agents -apple")).toEqual([]);
  expect(titles("star -galaxy")).toEqual(["Star Wars agents"]);
  expect(titles("agents is:unread")).toEqual(["Agents everywhere"]);
  expect(titles("star title:charts")).toEqual(["Star charts"]);
  expect(titles("agents category:tech")).toEqual(["Agents everywhere"]);
  expect(titles("agents -feed:daring")).toEqual(["Star Wars agents"]);
});
test("operators alone list posts without a search word, newest first", () => {
  expect(runSearch(db, "u", "feed:kottke", { fullText: true }).map(p => p.title)).toEqual(["Star Wars agents", "A quiet walk"]);
  expect(titles("is:starred")).toEqual(["Star charts"]);
  expect(titles("is:read")).toEqual(["Star Wars agents"]);
  expect(titles("feed:daring is:unread -title:charts")).toEqual(["Agents everywhere"]);
  expect(titles("-apple")).toEqual(["A quiet walk", "Star charts"]);
});
test("free tier: plain words match titles only, operators still work", () => {
  expect(titles("galaxy", false)).toEqual([]);
  expect(titles("star", false)).toEqual(["Star Wars agents", "Star charts"]);
  expect(titles("star feed:daring", false)).toEqual(["Star charts"]);
  expect(titles("star agents", false)).toEqual(["Star Wars agents"]);
  expect(titles("is:starred", false)).toEqual(["Star charts"]);
  expect(titles("-apple", false)).toEqual(["A quiet walk", "Agents everywhere", "Star Wars agents", "Star charts"]);   // titles hold no apple
});
test("nothing typed, or punctuation only, is no results rather than an error", () => {
  expect(titles("")).toEqual([]); expect(titles("   ")).toEqual([]); expect(titles('""')).toEqual([]);
  expect(titles("what? c++ (")).toEqual([]);
  expect(titles("nope:thing")).toEqual([]);
});
