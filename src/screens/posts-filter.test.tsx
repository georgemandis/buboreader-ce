import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { PostsScreen } from "./posts";
import { mountScreen } from "../test/ink-harness";

const ESC = "\x1b";
let db: Database;

beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const df = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  const gm = q.addFeed(db, "u", "https://gm.example/feed", "George Mandis", "https://gm.example");
  const item = (guid: string, title: string, day: number) => ({ guid, title, link: `https://x/${guid}`, content: `<p>${title}</p>`, summary: "", pubDate: `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`, author: "" });
  q.upsertFeedItems(db, df, [item("a", "Apple Q2 Results", 3), item("b", "New Banksy in London", 1)] as any);
  q.upsertFeedItems(db, gm, [item("c", "Soft-launching Little Irons", 2)] as any);
});
afterEach(() => closeDatabase(db));

function mount() {
  return mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
}

describe("PostsScreen / filter", () => {
  test("/ opens a prompt and typing narrows the list live", async () => {
    const s = mount();
    expect(s.lastFrame()).toContain("Apple Q2 Results");
    await s.type("/");
    expect(s.lastFrame()).toContain("/ ");
    await s.type("banksy");
    const f = s.lastFrame();
    expect(f).toContain("New Banksy in London");
    expect(f).not.toContain("Apple Q2 Results");
    expect(f).not.toContain("Little Irons");
    expect(f).toContain("1 of 3");
    await s.unmount();
  });

  test("Esc while typing clears the filter and restores the full list", async () => {
    const s = mount();
    await s.type("/banksy");
    await s.type(ESC);
    const f = s.lastFrame();
    expect(f).toContain("Apple Q2 Results");
    expect(f).toContain("Little Irons");
    expect(f).not.toContain("/ banksy");
    await s.unmount();
  });

  test("Enter keeps the filter and hands keys back to navigation", async () => {
    const s = mount();
    await s.type("/daring\r");
    let f = s.lastFrame();
    expect(f).toContain("/ daring (2 of 3)");
    expect(f).not.toContain("Little Irons");
    // j now navigates within the narrowed list instead of being typed
    await s.type("j");
    f = s.lastFrame();
    expect(f).toContain("/ daring (2 of 3)");
    expect(f).not.toContain("/ daringj");
    await s.unmount();
  });

  test("Esc on a filtered list clears the filter instead of going back", async () => {
    let backs = 0;
    const s = mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => { backs++; }} />);
    await s.type("/daring\r");
    await s.type(ESC);
    expect(backs).toBe(0);
    expect(s.lastFrame()).toContain("Little Irons");
    await s.type(ESC);
    expect(backs).toBe(1);
    await s.unmount();
  });

  test("no matches shows an empty state", async () => {
    const s = mount();
    await s.type("/zzzz");
    expect(s.lastFrame()).toContain("No matches");
    await s.unmount();
  });

  test("/ reopens the prompt with the previous text", async () => {
    const s = mount();
    await s.type("/daring\r");
    await s.type("/");
    expect(s.lastFrame()).toContain("/ daring");
    await s.type(ESC);
    expect(s.lastFrame()).toContain("Little Irons");
    await s.unmount();
  });
});

describe("PostsScreen / coalesced keystrokes", () => {
  test("'jjj' arriving in one stdin chunk moves the selection three rows", async () => {
    const s = mount();
    await s.raw("jjj");
    // 3 posts: Apple(0), Little Irons(1), Banksy(2) → selection lands on Banksy,
    // whose article shows in the right pane header.
    const f = s.lastFrame();
    const right = f.split("\n").map(l => l.split("│")[1] ?? "").join("\n");
    expect(right).toContain("New Banksy in London");
    await s.unmount();
  });
});

describe("PostsScreen / yank", () => {
  test("y copies the selected post's link via OSC 52 and shows a notice", async () => {
    const s = mount();
    await s.type("y");
    const expected = "\x1b]52;c;" + Buffer.from("https://x/a").toString("base64") + "\x07";
    expect(s.output()).toContain(expected);
    expect(s.lastFrame()).toContain("Copied link");
    await s.unmount();
  });
});

describe("PostsScreen / filter prompt vs notice", () => {
  test("the / prompt shows what you type even while a notice is on screen", async () => {
    const s = mount();
    await s.type("y");                               // "Copied link to clipboard" notice for 2 s
    expect(s.lastFrame()).toContain("Copied link");
    await s.type("/bank");
    const f = s.lastFrame();
    expect(f).toContain("/ bank");
    expect(f).not.toContain("Copied link");
    await s.unmount();
  });
});
