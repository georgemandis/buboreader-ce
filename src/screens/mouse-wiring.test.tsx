import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { PostsScreen } from "./posts";
import { FeedsScreen } from "./feeds";
import { SettingsScreen } from "./settings";
import { MouseProvider } from "../input/mouse-context";
import { mountScreen } from "../test/ink-harness";

let db: Database;
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const df = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  q.addFeed(db, "u", "https://gm.example/feed", "George Mandis", "https://gm.example");
  const item = (guid: string, title: string, day: number, content: string) => ({ guid, title, link: `https://x/${guid}`, content, summary: "", pubDate: `2026-01-${String(day).padStart(2, "0")}T00:00:00Z`, author: "" });
  q.upsertFeedItems(db, df, [
    item("a", "Apple Q2 Results", 3, "<p>apple body</p>"),
    item("b", "Banksy in London", 2, "<p>banksy body</p>" + "<p>filler</p>".repeat(40)),
    item("c", "Cat picture post", 1, '<p>intro</p><img src="https://img.example/cat.png" alt="A cat">'),
  ] as any);
});
afterEach(() => closeDatabase(db));
const withMouse = (el: React.ReactElement) => mountScreen(<MouseProvider enabled>{el}</MouseProvider>, { columns: 120, rows: 30 });
const click = (col1: number, row1: number) => `[<0;${col1};${row1}M`;

describe("Posts screen mouse", () => {
  // Layout at 120x30 (standalone PostsScreen): row 1 = read indicator, row 2 = "↑ more"
  // slot, rows 3.. = post rows; list is 42 cols wide, divider at col 43, article from col 44.
  test("clicking a list row selects it; wheel over the list moves the selection", async () => {
    const s = withMouse(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await s.raw(click(10, 2));                    // second row → Banksy
    expect(s.lastFrame()).toContain("banksy body");
    await s.raw("[<65;10;2M");                    // wheel down → Cat
    expect(s.lastFrame()).toContain("A cat");     // placeholder alt visible in article
    await s.raw("[<64;10;2M"); await s.raw("[<64;10;2M"); // wheel up twice → Apple
    expect(s.lastFrame()).toContain("apple body");
    await s.unmount();
  });
  test("wheel over the article scrolls it", async () => {
    const s = withMouse(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await s.raw(click(10, 2));                    // Banksy (long)
    await s.raw("[<65;80;15M");                   // wheel down over article
    expect(s.lastFrame()).toContain("lines above");
    await s.unmount();
  });
  test("clicking an [image N] placeholder line opens the viewer on that image", async () => {
    const s = withMouse(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />);
    await s.raw(click(10, 3));                    // Cat post
    const rows = s.lastFrame().split("\n");
    const r = rows.findIndex(l => l.includes("[image 1: A cat]"));
    expect(r).toBeGreaterThan(0);
    await s.raw(click(60, r + 1));
    await new Promise(res => setTimeout(res, 300));
    expect(s.lastFrame()).toContain("image 1 of 1: A cat");
    await s.unmount();
  });
});

describe("Feeds screen mouse", () => {
  test("click selects a feed; clicking the selected feed opens it", async () => {
    let opened: number | null = null;
    const s = withMouse(<FeedsScreen db={db} userId="u" onBack={() => {}} onViewFeed={(id) => { opened = id; }} />);
    await s.raw(click(10, 2));                    // second feed row (rows start at 1)
    expect(s.lastFrame()).toContain("> George Mandis");
    expect(opened).toBeNull();
    await s.raw(click(10, 2));
    expect(opened).not.toBeNull();
    await s.unmount();
  });
});

describe("Settings mouse toggle", () => {
  test("shows the mouse setting, toggles it with Enter and persists it", async () => {
    let enabled = false;
    const s = withMouse(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} mouseEnabled={enabled} onToggleMouse={() => { enabled = !enabled; q.setUserSetting(db, "u", "mouse", enabled ? "on" : "off"); }} />);
    expect(s.lastFrame()).toContain("Mouse: off");
    await s.type("jjj\r");                        // Mouse is the 4th row
    expect(enabled).toBe(true);
    expect(q.getUserSetting(db, "u", "mouse")).toBe("on");
    await s.unmount();
  });
});

describe("Settings theme row", () => {
  test("shows the theme and cycles it with Enter", async () => {
    let theme = "bubo";
    const s = withMouse(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} themeName={theme} onCycleTheme={() => { theme = "mono"; }} />);
    expect(s.lastFrame()).toContain("Theme: Bubo");
    await s.type("jjjjj\r");                      // Theme is the 6th row (after Saved searches)
    expect(theme).toBe("mono");
    await s.unmount();
  });
});

describe("Settings auto-read row", () => {
  test("shows the auto mark-read setting and toggles it with Enter", async () => {
    let on = false;
    const s = withMouse(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} autoRead={on} onToggleAutoRead={() => { on = !on; }} />);
    expect(s.lastFrame()).toContain("Auto-read after 5 s: off");
    await s.type("j\r");                          // Auto-read is the 2nd row
    expect(on).toBe(true);
    await s.unmount();
  });
});

describe("Settings links row", () => {
  test("shows the link mode and toggles it with Enter", async () => {
    let mode = "urls";
    const s = withMouse(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} linkMode={mode as any} onToggleLinkMode={() => { mode = "clickable"; }} />);
    expect(s.lastFrame()).toContain("Links: show URLs");
    await s.type("jj\r");                         // Links is the 3rd row
    expect(mode).toBe("clickable");
    await s.unmount();
  });
});
