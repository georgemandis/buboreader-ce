import { describe, it, expect } from "bun:test";
import { normalizeItem } from "./parser";
import { discoverFeedsFromHTML } from "./fetcher";
import { cleanTitle } from "./clean-title";

describe("parser", () => {
  it("normalizes an RSS item", () => {
    const item = normalizeItem({
      title: "Test Post",
      link: "https://example.com/post",
      guid: "https://example.com/post",
      description: "A test post",
      pubDate: "2025-01-01T00:00:00Z",
      creator: "Author",
    });

    expect(item.title).toBe("Test Post");
    expect(item.link).toBe("https://example.com/post");
    expect(item.guid).toBe("https://example.com/post");
    expect(item.summary).toBe("A test post");
    expect(item.author).toBe("Author");
  });

  it("handles missing fields gracefully", () => {
    const item = normalizeItem({});
    expect(item.title).toBe("(untitled)");
    expect(item.guid).toBe("");
    expect(item.link).toBe("");
  });

  it("prefers content:encoded over description", () => {
    const item = normalizeItem({
      "content:encoded": "<p>Full content</p>",
      description: "Short summary",
    });
    expect(item.content).toBe("<p>Full content</p>");
    expect(item.summary).toBe("Short summary");
  });
});

describe("discoverFeedsFromHTML", () => {
  it("discovers RSS feeds from link tags", () => {
    const html = `<html><head>
      <link rel="alternate" type="application/rss+xml" title="My Blog" href="/feed.xml" />
    </head><body></body></html>`;

    const feeds = discoverFeedsFromHTML(html, "https://example.com");
    expect(feeds).toHaveLength(1);
    expect(feeds[0].url).toBe("https://example.com/feed.xml");
    expect(feeds[0].title).toBe("My Blog");
    expect(feeds[0].type).toBe("application/rss+xml");
  });

  it("discovers Atom and JSON feeds", () => {
    const html = `<html><head>
      <link rel="alternate" type="application/atom+xml" title="Atom" href="/atom.xml" />
      <link rel="alternate" type="application/feed+json" title="JSON" href="/feed.json" />
    </head><body></body></html>`;

    const feeds = discoverFeedsFromHTML(html, "https://example.com");
    expect(feeds).toHaveLength(2);
    expect(feeds[0].type).toBe("application/atom+xml");
    expect(feeds[1].type).toBe("application/feed+json");
  });

  it("resolves relative URLs", () => {
    const html = `<link rel="alternate" type="application/rss+xml" href="../blog/feed.xml" />`;
    const feeds = discoverFeedsFromHTML(html, "https://example.com/pages/about");
    expect(feeds[0].url).toBe("https://example.com/blog/feed.xml");
  });

  it("ignores non-feed alternate links", () => {
    const html = `<link rel="alternate" type="text/html" href="/page" />`;
    const feeds = discoverFeedsFromHTML(html, "https://example.com");
    expect(feeds).toHaveLength(0);
  });

  it("returns empty array for pages with no feeds", () => {
    const html = `<html><head><title>No feeds</title></head><body></body></html>`;
    const feeds = discoverFeedsFromHTML(html, "https://example.com");
    expect(feeds).toHaveLength(0);
  });
});

describe("cleanTitle", () => {
  it("trims and collapses runs of whitespace", () => {
    expect(cleanTitle("  Meat proxy   (noun) : a person  ")).toBe("Meat proxy (noun) : a person");
    expect(cleanTitle("Anil Dash built\n a sensor\t to use")).toBe("Anil Dash built a sensor to use");
  });
  it("decodes numeric and named HTML entities left in titles", () => {
    expect(cleanTitle("New vocabulary term: &#8220;soft secession&#8221;")).toBe("New vocabulary term: “soft secession”");
    expect(cleanTitle("Tom &amp; Jerry &#x2014; again &hellip;")).toBe("Tom & Jerry — again …");
    expect(cleanTitle("A&nbsp;B")).toBe("A B");
  });
  it("leaves clean titles unchanged", () => {
    expect(cleanTitle("The iPhone Duo")).toBe("The iPhone Duo");
  });
});

describe("normalizeItem title cleaning", () => {
  it("stores a cleaned title", () => {
    const item = normalizeItem({ title: "  &#8220;Scientists have found  that people...", link: "https://x/1" });
    expect(item.title).toBe("“Scientists have found that people...");
  });
});
