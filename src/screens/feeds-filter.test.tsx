import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { FeedsScreen } from "./feeds";
import { mountScreen } from "../test/ink-harness";

const ESC = "\x1b";
let db: Database;
beforeEach(() => {
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  q.addFeed(db, "u", "https://gm.example/feed", "George Mandis", "https://gm.example");
  q.addFeed(db, "u", "https://kottke.org/feed", "kottke.org", "https://kottke.org");
});
afterEach(() => closeDatabase(db));
const mount = (onBack = () => {}) => mountScreen(<FeedsScreen db={db} userId="u" onBack={onBack} onViewFeed={() => {}} />);

describe("FeedsScreen / filter", () => {
  test("/ narrows feeds by title as you type", async () => {
    const s = mount();
    await s.type("/mand");
    const f = s.lastFrame();
    expect(f).toContain("George Mandis");
    expect(f).not.toContain("Daring Fireball");
    expect(f).not.toContain("kottke.org");
    expect(f).toContain("1 of 3");
    await s.unmount();
  });
  test("matches the feed URL too", async () => {
    const s = mount();
    await s.type("/kottke.org/feed");
    expect(s.lastFrame()).toContain("kottke.org");
    expect(s.lastFrame()).not.toContain("George Mandis");
    await s.unmount();
  });
  test("Enter keeps the filter and Esc clears it before going back", async () => {
    let backs = 0;
    const s = mount(() => { backs++; });
    await s.type("/daring\r");
    expect(s.lastFrame()).not.toContain("George Mandis");
    await s.type(ESC);
    expect(backs).toBe(0);
    expect(s.lastFrame()).toContain("George Mandis");
    await s.type(ESC);
    expect(backs).toBe(1);
    await s.unmount();
  });
});
