// `u` goes back wherever Esc does; half-page scrolling moved to Ctrl-d / Ctrl-u.
import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "./db/database";
import * as q from "./db/queries";
import { PostsScreen, POSTS_HINTS } from "./screens/posts";
import { HelpScreen } from "./screens/help";
import { SearchScreen } from "./screens/search";
import { SettingsScreen } from "./screens/settings";
import { mountScreen } from "./test/ink-harness";
import { clearPostCache } from "./render/post-cache";
import { LOCAL_CONTEXT } from "./edition/context";

const CTRL_D = "\x04"; const CTRL_U = "\x15"; const ESC = "\x1b";
let db: Database;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
// The article body renders a beat after the pane opens; CI runners are slower than a laptop.
const waitFor = async (frame: () => string, text: string, ms = 3000) => { const end = Date.now() + ms; while (!frame().includes(text) && Date.now() < end) await sleep(25); };

beforeEach(() => {
  clearPostCache();                                          // post bodies are cached by id across files; in-memory ids restart at 1
  db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://a.example/rss", "A feed", null);
  q.upsertFeedItems(db, f, Array.from({ length: 40 }, (_, i) => ({
    guid: `g${i}`, title: `Post ${i} ${i % 2 ? "rust" : "go"}`, link: `https://a.example/${i}`, content: Array.from({ length: 60 }, (_, l) => `<p>Line ${l} of post ${i}</p>`).join(""),
    summary: "", pubDate: new Date(Date.UTC(2026, 10, 20, 12, 0, 0) - i * 3_600_000).toISOString(), author: "", imageUrl: null,
  })));
});
afterEach(() => closeDatabase(db));

const posts = (opts: Partial<React.ComponentProps<typeof PostsScreen>> = {}, backs = { n: 0 }) =>
  mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => { backs.n++; }} layout="panes" {...opts} />, { columns: 120, rows: 30 });

describe("Posts", () => {
  test("u goes back from the list; Ctrl-d and Ctrl-u move half a page; plain d does nothing", async () => {
    const backs = { n: 0 };
    const s = posts({}, backs);
    const selected = () => /│\s{2}(Post \d+ \w+)/.exec(s.lastFrame())?.[1];   // the article pane names the selected post
    expect(selected()).toBe("Post 0 go");
    await s.type(CTRL_D);
    expect(selected()).not.toBe("Post 0 go");
    await s.type(CTRL_U);
    expect(selected()).toBe("Post 0 go");
    await s.type("d");
    expect(selected()).toBe("Post 0 go");
    expect(backs.n).toBe(0);
    await s.type("u");
    expect(backs.n).toBe(1);
    await s.unmount();
  });

  test("on a filtered list u clears the filter first, like Esc; in the filter prompt u is a letter", async () => {
    const backs = { n: 0 };
    const s = posts({}, backs);
    await s.type("/"); await s.type("rust"); await s.type("\r");
    expect(s.lastFrame()).toContain("Post 1 rust");
    expect(s.lastFrame()).not.toContain("Post 0 go");
    await s.type("u");
    expect(backs.n).toBe(0);
    expect(s.lastFrame()).toContain("Post 0 go");          // the filter is gone, the screen stays
    await s.type("/"); await s.type("u");
    expect(s.lastFrame()).toMatch(/\/ u/);                  // typed into the prompt
    expect(backs.n).toBe(0);
    await s.type(ESC);
    await s.unmount();
  });

  test("article pane: Ctrl-d scrolls the article, u goes back", async () => {
    const backs = { n: 0 };
    const s = posts({}, backs);
    await s.type("l");                                      // to the article pane
    await waitFor(() => s.lastFrame(), "Line 0 of post 0");
    const top = s.lastFrame();
    expect(top).toContain("Line 0 of post 0");
    await s.type(CTRL_D);
    expect(s.lastFrame()).not.toContain("Line 0 of post 0");
    await s.type(CTRL_U);
    await waitFor(() => s.lastFrame(), "Line 0 of post 0");
    expect(s.lastFrame()).toContain("Line 0 of post 0");
    await s.type("u");
    expect(backs.n).toBe(1);
    await s.unmount();
  });

  test("focus reader: Ctrl-d scrolls, u returns to the list", async () => {
    const s = posts({ layout: "focus" });
    await s.type("\r");
    await waitFor(() => s.lastFrame(), "Line 0 of post 0");
    expect(s.lastFrame()).toContain("Line 0 of post 0");
    await s.type(CTRL_D);
    expect(s.lastFrame()).not.toContain("Line 0 of post 0");
    await s.type(CTRL_U);
    await waitFor(() => s.lastFrame(), "Line 0 of post 0");
    expect(s.lastFrame()).toContain("Line 0 of post 0");
    await s.type("u");
    expect(s.lastFrame()).not.toContain("Line 0 of post 0");   // the list again
    expect(s.lastFrame()).toContain("Post 1 rust");
    await s.unmount();
  });

  test("the hints advertise ^d/^u, never d/u", () => {
    const all = JSON.stringify([POSTS_HINTS.list({ starred: false, showRead: false, panes: true }), POSTS_HINTS.article(0)]);
    expect(all).toContain('"^d/^u"');
    expect(all).not.toContain('"d/u"');
  });
});

describe("other screens", () => {
  test("Help: u goes back, Ctrl-d scrolls", async () => {
    let backs = 0;
    const s = mountScreen(<HelpScreen ctx={LOCAL_CONTEXT} onBack={() => { backs++; }} />, { columns: 80, rows: 20 });
    const top = s.lastFrame();
    await s.type(CTRL_D);
    expect(s.lastFrame()).not.toBe(top);
    await s.type("u");
    expect(backs).toBe(1);
    await s.unmount();
  });

  test("Settings: u goes back from the menu and from a subview; in Your name it is a letter", async () => {
    let backs = 0;
    const s = mountScreen(<SettingsScreen db={db} userId="u" onBack={() => { backs++; }} onUpdate={async () => {}} ctx={LOCAL_CONTEXT} />, { columns: 120, rows: 40 });
    for (let i = 0; i < 20; i++) { if (/>\s+Stats/.test(s.lastFrame())) break; await s.type("j"); }
    await s.type("\r");
    expect(s.lastFrame()).toContain("Feeds: 1");            // the Stats view
    await s.type("u");
    expect(s.lastFrame()).not.toContain("Feeds: 1");        // back to the menu
    expect(s.lastFrame()).toContain("Reading");
    expect(backs).toBe(0);
    for (let i = 0; i < 20; i++) { if (/>\s+Your name/.test(s.lastFrame())) break; await s.type("k"); }
    for (let i = 0; i < 20; i++) { if (/>\s+Your name/.test(s.lastFrame())) break; await s.type("j"); }
    await s.type("\r");
    await s.type("u");
    expect(s.lastFrame()).toContain("Name: u");
    await s.type(ESC);
    await s.type("u");
    expect(backs).toBe(1);
    await s.unmount();
  });

  test("Search: u goes back while browsing; in the prompt it is a letter", async () => {
    let backs = 0;
    const s = mountScreen(<SearchScreen db={db} userId="u" onBack={() => { backs++; }} onSelectPost={() => {}} />, { columns: 120, rows: 40 });
    await s.type("r"); await s.type("u"); await s.type("s"); await s.type("t");
    expect(backs).toBe(0);
    expect(s.lastFrame()).toContain("rust");                // u typed into the prompt
    await s.type("\r"); await sleep(80);
    expect(s.lastFrame()).toContain("Post 1 rust");
    await s.type("u");
    expect(backs).toBe(1);
    await s.unmount();
  });

});
