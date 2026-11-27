// JSON Feed (jsonfeed.org) is a feed format like RSS and Atom: the fetcher reads it too.
import { test, expect } from "bun:test";
import { parseJsonFeed, looksLikeJson } from "./json-feed";
import { fetchFeed } from "./fetcher";

const DOC = {
  version: "https://jsonfeed.org/version/1.1", title: "My Example Feed", home_page_url: "https://example.org/", feed_url: "https://example.org/feed.json",
  authors: [{ name: "Feed Author" }],
  items: [
    { id: "2", url: "https://example.org/second", title: "Second <em>post</em>", content_html: "<p>Hello, <b>world</b></p>", summary: "A short summary", date_published: "2026-11-20T10:00:00Z", authors: [{ name: "Ann" }], image: "https://example.org/a.png" },
    { id: "https://example.org/first", content_text: "Plain text only\nwith two lines", date_modified: "2026-11-19T10:00:00Z", author: { name: "Old Style" } },
    { url: "https://example.org/no-id", title: "No id", content_text: "x" },
  ],
};

test("recognises a JSON document, with or without a byte-order mark or leading space", () => {
  expect(looksLikeJson('{"version":"x"}')).toBe(true); expect(looksLikeJson('﻿ \n {"a":1}')).toBe(true);
  expect(looksLikeJson("<?xml version='1.0'?><rss/>")).toBe(false); expect(looksLikeJson("")).toBe(false);
});

test("maps a JSON Feed onto the same shape as RSS and Atom", () => {
  const feed = parseJsonFeed(JSON.stringify(DOC), "https://example.org/feed.json");
  expect(feed.title).toBe("My Example Feed"); expect(feed.siteUrl).toBe("https://example.org/");
  expect(feed.items[0]).toMatchObject({ guid: "2", link: "https://example.org/second", content: "<p>Hello, <b>world</b></p>", summary: "A short summary", pubDate: "2026-11-20T10:00:00Z", author: "Ann", imageUrl: "https://example.org/a.png" });
  expect(feed.items[0]!.title).toContain("Second");
  expect(feed.items[1]).toMatchObject({ guid: "https://example.org/first", link: "https://example.org/first", pubDate: "2026-11-19T10:00:00Z", author: "Old Style", imageUrl: null });
  expect(feed.items[1]!.content).toBe("<p>Plain text only<br>with two lines</p>");       // text becomes paragraphs, escaped
  expect(feed.items[2]).toMatchObject({ guid: "https://example.org/no-id", author: "Feed Author" });   // the feed's author stands in
});

test("escapes text content, and refuses a JSON document that is not a feed", () => {
  const feed = parseJsonFeed(JSON.stringify({ version: "https://jsonfeed.org/version/1", title: "t", items: [{ id: "1", content_text: "a < b & c" }] }), "u");
  expect(feed.items[0]!.content).toBe("<p>a &lt; b &amp; c</p>");
  expect(() => parseJsonFeed('{"hello":"world"}', "u")).toThrow("not a JSON Feed");
  expect(() => parseJsonFeed('{"version":"https://jsonfeed.org/version/1.1","items":"nope"}', "u")).toThrow("not a JSON Feed");
});

test("fetchFeed reads a JSON Feed over HTTP, and still reads XML", async () => {
  const server = Bun.serve({ port: 0, fetch(req) {
    if (new URL(req.url).pathname === "/feed.json") return new Response(JSON.stringify(DOC), { headers: { "Content-Type": "application/feed+json" } });
    if (new URL(req.url).pathname === "/plain.json") return new Response('{"hello":"world"}', { headers: { "Content-Type": "application/json" } });
    return new Response('<?xml version="1.0"?><rss version="2.0"><channel><title>X</title><item><title>one</title><guid>g1</guid></item></channel></rss>', { headers: { "Content-Type": "application/rss+xml" } });
  } });
  try {
    const j = await fetchFeed(`http://localhost:${server.port}/feed.json`);
    expect(j.error).toBeNull(); expect(j.feed!.title).toBe("My Example Feed"); expect(j.feed!.items).toHaveLength(3);
    const x = await fetchFeed(`http://localhost:${server.port}/feed.xml`);
    expect(x.error).toBeNull(); expect(x.feed!.items[0]!.guid).toBe("g1");
    const bad = await fetchFeed(`http://localhost:${server.port}/plain.json`);
    expect(bad.feed).toBeNull(); expect(bad.error).toContain("not a JSON Feed");
  } finally { server.stop(true); }
});
