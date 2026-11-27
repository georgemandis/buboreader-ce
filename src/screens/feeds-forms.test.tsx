import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { FeedsScreen, splitUrls } from "./feeds";
import { mountScreen } from "../test/ink-harness";

const ESC = "\x1b";
let db: Database;
beforeEach(() => {
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  q.addFeed(db, "u", "https://gm.example/feed", "George Mandis", "https://gm.example");
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

describe("FeedsScreen / add form", () => {
  test("Esc cancels Add Feed and returns to the list", async () => {
    let backs = 0;
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => { backs++; }} onViewFeed={() => {}} />);
    await s.type("a");
    expect(s.lastFrame()).toContain("URL:");
    await s.type(ESC);
    expect(s.lastFrame()).not.toContain("URL:");
    expect(s.lastFrame()).toContain("Daring Fireball");
    expect(backs).toBe(0);
    await s.unmount();
  });

  test("an unreachable URL reports the error on the result line instead of hanging; Esc returns to the list", async () => {
    const fetchers = {
      fetchFeed: async () => ({ feed: null, error: "Could not reach host" }) as any,
      discoverFeeds: async () => { throw new Error("getaddrinfo ENOTFOUND nope.invalid"); },
    };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />);
    await s.type("a");
    await s.type("nope.invalid\r");
    await sleep(80);
    const f = s.lastFrame();
    expect(f).not.toContain("Discovering feeds");
    expect(f).toMatch(/✗ https:\/\/nope\.invalid.*Could not reach/i);
    await s.type(ESC);
    expect(s.lastFrame()).toContain("Daring Fireball");
    await s.unmount();
  });

  test("Esc during discovery lets it finish, then shows the result; Esc again returns to the list", async () => {
    let resolve!: (v: unknown) => void;
    const fetchers = {
      fetchFeed: () => new Promise<any>(r => { resolve = r; }),
      discoverFeeds: async () => [],
    };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />);
    await s.type("a");
    await s.type("slow.example\r");
    expect(s.lastFrame()).toMatch(/… https:\/\/slow\.example/);
    await s.type(ESC);
    resolve({ feed: null, error: "late" });
    await sleep(80);
    expect(s.lastFrame()).toMatch(/✗ https:\/\/slow\.example/);
    expect(s.lastFrame()).toContain("Done.");
    await s.type(ESC);
    expect(s.lastFrame()).toContain("Daring Fireball");
    await s.unmount();
  });
});

describe("FeedsScreen / batch add", () => {
  test("a URL with credentials is refused without a fetch, the batch carries on, and the password is never shown", async () => {
    let fetched: string[] = [];
    const fetchers = {
      fetchFeed: async (url: string) => { fetched.push(url); return { feed: { title: "Okay Feed", siteUrl: null, items: [] }, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: null, status: 200, retryAfterSeconds: null } as any; },
      discoverFeeds: async () => [],
    };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 140, rows: 30 });
    await s.type("a");
    await s.type("https://alice:s3cret@private.example/feed https://ok.example/feed\r");
    await sleep(150);
    const f = s.lastFrame();
    expect(f).toMatch(/✗ https:\/\/\*\*\*@private\.example\/feed.*Bubo doesn't support password-protected feeds yet\./);
    expect(f).toContain("Okay Feed");
    expect(f).not.toContain("s3cret"); expect(f).not.toContain("alice");
    expect(fetched).toEqual(["https://ok.example/feed"]);
    expect((db.query("SELECT COUNT(*) c FROM feeds WHERE url LIKE '%private%'").get() as any).c).toBe(0);
    await s.unmount();
  });
  test("a feed that answers 401 is reported as asking for a password", async () => {
    const fetchers = {
      fetchFeed: async () => ({ feed: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: "HTTP 401", status: 401, retryAfterSeconds: null }) as any,
      discoverFeeds: async () => [],
    };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 140, rows: 30 });
    await s.type("a"); await s.type("locked.example/feed\r"); await sleep(120);
    expect(s.lastFrame()).toContain("This feed asks for a password. Bubo doesn't support password-protected feeds yet.");
    await s.unmount();
  });
  test("the Add field takes the address of an OPML file: its feeds are imported and fetched, and the result says so", async () => {
    const ok = (title: string) => ({ feed: { title, siteUrl: null, items: [{ guid: title, title: "p", link: "https://x/" + title, content: "", summary: "", pubDate: new Date().toISOString(), author: "", imageUrl: null }] }, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: null, status: 200, retryAfterSeconds: null }) as any;
    const fetchers = {
      fetchFeed: async (url: string) => url.endsWith(".opml") ? ({ feed: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: "Feed not recognized as RSS 1 or 2.", status: 200, retryAfterSeconds: null }) as any : ok(url),
      discoverFeeds: async () => [],
      fetchOpml: async (url: string) => { if (!url.endsWith(".opml")) throw new Error("That address did not return an OPML file."); return '<?xml version="1.0"?><opml version="2.0"><body><outline text="Tech"><outline type="rss" text="One" xmlUrl="https://one.example/feed"/><outline type="rss" text="Two" xmlUrl="https://two.example/feed"/></outline></body></opml>'; },
    };
    const before = (db.query("SELECT COUNT(*) c FROM subscriptions").get() as any).c;
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 140, rows: 30 });
    await s.type("a"); await s.type("example.com/subs.opml\r"); await sleep(200);
    expect(s.lastFrame()).toMatch(/✓ .*Imported 2 feeds\. Fetched 2: 2 new posts\./);
    expect((db.query("SELECT COUNT(*) c FROM subscriptions").get() as any).c).toBe(before + 2);
    expect((db.query("SELECT category FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE f.url = 'https://one.example/feed'").get() as any).category).toBe("Tech");
    await s.unmount();
  });
  test("splitUrls takes newlines, spaces and commas, trims, dedupes and adds https://", () => {
    expect(splitUrls("a.com, https://b.org\nc.net  https://b.org")).toEqual(["https://a.com", "https://b.org", "https://c.net"]);
    expect(splitUrls("   ")).toEqual([]);
  });

  const feedOf = (title: string) => ({ feed: { title, siteUrl: null, items: [{ guid: title, title: `${title} post`, link: `https://x/${title}`, content: "", summary: "", pubDate: "2026-01-01T00:00:00Z", author: "", imageUrl: null }] }, etag: null, lastModified: null }) as any;

  test("a pasted batch adds in order, continues past a failure, and lists one result per URL", async () => {
    const fetchers = {
      fetchFeed: async (url: string) => url.includes("a.example") ? feedOf("Feed A") : url.includes("c.example") ? feedOf("Feed C") : ({ feed: null, error: "nope" } as any),
      discoverFeeds: async (url: string) => { if (url.includes("b.example")) throw new Error("getaddrinfo ENOTFOUND b.example"); return []; },
    };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 100, rows: 30 });
    await s.type("a");
    await s.type("a.example/feed, b.example\nc.example/feed\r");
    await sleep(150);
    const f = s.lastFrame();
    expect(f).toMatch(/✓ Feed A \(1 item\)/);
    expect(f).toMatch(/✗ https:\/\/b\.example/);
    expect(f).toMatch(/✓ Feed C \(1 item\)/);
    expect(f.indexOf("Feed A")).toBeLessThan(f.indexOf("b.example"));
    await s.type(ESC);
    expect(s.lastFrame()).toContain("Feed A");
    expect(s.lastFrame()).toContain("Feed C");
    await s.unmount();
  });

  test("Esc finishes the current URL, skips the rest, and shows the results", async () => {
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    const fetchers = {
      fetchFeed: async (url: string) => { if (url.includes("slow")) await gate; return feedOf(url.includes("slow") ? "Slow" : "Fast"); },
      discoverFeeds: async () => [],
    };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 100, rows: 30 });
    await s.type("a");
    await s.type("slow.example fast.example\r");
    await sleep(60);
    await s.type(ESC);                 // stop after the current one
    release(); await sleep(80);
    const f = s.lastFrame();
    expect(f).toMatch(/✓ Slow/);                                                     // the in-flight URL was finished, not thrown away
    expect(f).toMatch(/– https:\/\/fast\.example/);
    expect(f).toContain("Done.");
    expect(q.getUserSubscriptions(db, "u").some(x => x.title === "Slow")).toBe(true);
    expect(q.getUserSubscriptions(db, "u").some(x => x.title === "Fast")).toBe(false);   // the next URL never started
    await s.type(ESC);
    expect(s.lastFrame()).toContain("Daring Fireball");
    await s.unmount();
  });

  test("a long batch is windowed so the latest results and Done. stay visible", async () => {
    const fetchers = { fetchFeed: async (url: string) => feedOf(url.replace("https://", "").split(".")[0]), discoverFeeds: async () => [] };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />, { columns: 100, rows: 20 });
    await s.type("a");
    await s.type(Array.from({ length: 40 }, (_, i) => `f${String(i).padStart(2, "0")}.example`).join(" ") + "\r");
    for (let i = 0; i < 100 && !s.lastFrame().includes("Done."); i++) await sleep(100);
    const f = s.lastFrame();
    expect(f.split("\n").length).toBeLessThanOrEqual(16);
    expect(f).toContain("Done.");
    expect(f).toMatch(/✓ f39/);
    expect(f).toMatch(/↑ \d+ more/);
    await s.unmount();
  }, 30000);
});

describe("FeedsScreen / rows", () => {
  test("rows show unread counts, sort by title, and the selected row explains its marker", async () => {
    const df = q.getUserSubscriptions(db, "u").find(x => x.title === "Daring Fireball")!;
    q.upsertFeedItems(db, df.feedId, [1, 2, 3].map(i => ({ guid: `g${i}`, title: `P${i}`, link: `https://x/${i}`, content: "", summary: "", pubDate: "2026-01-01T00:00:00Z", author: "", imageUrl: null })));
    q.updateFeedMeta(db, df.feedId, { lastError: "HTTP 503", lastFetched: new Date(Date.now() - 14 * 60_000).toISOString() });
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} />, { columns: 100, rows: 30 });
    const f = s.lastFrame();
    expect(f).toMatch(/> Daring Fireball\s+uncategorized\s+3\s+!/);
    expect(f).toMatch(/George Mandis\s+uncategorized\s+0/);
    expect(f.indexOf("Daring Fireball")).toBeLessThan(f.indexOf("George Mandis"));
    expect(f).toContain("Last attempt failed 14m ago: HTTP 503");
    await s.unmount();
  });
});

describe("FeedsScreen / list", () => {
  test("a long list scrolls inside the available rows with more-indicators", async () => {
    for (let i = 0; i < 30; i++) q.addFeed(db, "u", `https://f${i}.example/feed`, `Feed number ${String(i).padStart(2, "0")}`, null);
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} />, { columns: 80, rows: 20 });
    const f = s.lastFrame();
    // The screen gets rows - 4 (header and footer) lines; it must not render more than that.
    expect(f.split("\n").length).toBeLessThanOrEqual(16);
    expect(f).toMatch(/↓ \d+ more/);
    await s.type("G");
    expect(s.lastFrame()).toMatch(/↑ \d+ more/);
    expect(s.lastFrame()).toContain("Feed number 29");
    await s.unmount();
  });

});

describe("FeedsScreen / add through fetch health", () => {
  test("adding a URL whose feed is disabled behaves like a nudge: subscribes and keeps the state when the fetch fails", async () => {
    q.ensureUser(db, "someone");
    q.addFeed(db, "someone", "https://dead.example/feed", "Dead", null);
    db.run("UPDATE feeds SET fetch_state='disabled', state_since='2026-10-20T00:00:00.000Z', last_error_kind='gone' WHERE url='https://dead.example/feed'");
    const fetchers = { fetchFeed: async () => ({ feed: null, error: "HTTP 404", status: 404, retryAfterSeconds: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false }) as any, discoverFeeds: async () => [] };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />);
    await s.type("a"); await s.type("https://dead.example/feed"); await s.type("\r"); await sleep(80);
    expect(s.lastFrame()).toContain("Dead (disabled, still failing: HTTP 404 or gone)");
    expect(db.query("SELECT COUNT(*) c FROM subscriptions WHERE user_id='u' AND feed_id=(SELECT id FROM feeds WHERE url='https://dead.example/feed')").get()).toEqual({ c: 1 });
    expect(db.query("SELECT fetch_state s FROM feeds WHERE url='https://dead.example/feed'").get()).toEqual({ s: "disabled" });
    const { opsFor } = await import("../db/ops");
    expect(opsFor(db).query("SELECT source, kind FROM fetch_failures").get()).toEqual({ source: "add", kind: "gone" });
    await s.unmount();
  });
  test("a successful add records the outcome with source add and sets last_success_at", async () => {
    const fetchers = { fetchFeed: async () => ({ feed: { title: "New", siteUrl: null, items: [{ guid: "g", title: "t", link: "https://n.example/1", content: "", summary: "", pubDate: "", author: "", imageUrl: null }] }, error: null, status: 200, retryAfterSeconds: null, etag: null, lastModified: null, redirectedUrl: null, notModified: false }) as any, discoverFeeds: async () => [] };
    const s = mountScreen(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={() => {}} fetchers={fetchers} />);
    await s.type("a"); await s.type("https://n.example/feed"); await s.type("\r"); await sleep(80);
    expect(s.lastFrame()).toContain("New (1 item)");
    expect((db.query("SELECT last_success_at ls, host FROM feeds WHERE url='https://n.example/feed'").get() as any)).toEqual({ ls: expect.any(String), host: "n.example" });
    await s.unmount();
  });
});
