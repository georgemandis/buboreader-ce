import { test, expect, beforeEach, afterEach } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { App } from "../app";
import { mountScreen } from "../test/ink-harness";

// Home: the newest unread posts with the Posts list keys, a strip of screens
// on uppercase hotkeys, a summary header and two status lines.
const ME = "A1qb0xN3HomeHomeHomeHo";
const OTHERS = ["B2OtherOtherOtherOther", "C3ThirdThirdThirdThird"];
let db: Database;
let ids: number[];
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:");
  q.ensureUser(db, ME);
  for (const u of OTHERS) q.ensureUser(db, u);
  const a = q.addFeed(db, ME, "https://a.example/feed", "A feed", null);
  const b = q.addFeed(db, ME, "https://b.example/feed", "B feed", null);
  for (const u of OTHERS) { q.addFeed(db, u, "https://a.example/feed", "A feed", null); q.addFeed(db, u, "https://b.example/feed", "B feed", null); }
  const h = 3_600_000;
  q.upsertFeedItems(db, a, [1, 2, 3, 4].map(i => ({ guid: `a${i}`, title: `Alpha post ${i}`, link: `https://a.example/${i}`, content: `<p>Alpha body ${i}</p>`, summary: "", pubDate: new Date(Date.now() - i * h).toISOString(), author: null, imageUrl: null })));
  q.upsertFeedItems(db, b, [1, 2].map(i => ({ guid: `b${i}`, title: `Beta post ${i}`, link: `https://b.example/${i}`, content: `<p>Beta body ${i}</p>`, summary: "", pubDate: new Date(Date.now() - (i + 10) * h).toISOString(), author: null, imageUrl: null })));
  q.updateFeedMeta(db, a, { lastFetched: new Date(Date.now() - 14 * 60_000).toISOString() });
  q.updateFeedMeta(db, b, { lastError: "HTTP 503", lastFetched: new Date(Date.now() - 20 * 60_000).toISOString() });
  ids = (db.query("SELECT id FROM feed_items ORDER BY pub_date DESC").all() as { id: number }[]).map(r => r.id);
  for (const u of OTHERS) q.setRead(db, u, ids[1], true, { opened: true });
  q.setStarred(db, ME, ids[2], true);
  q.saveFilter(db, ME, "Alpha things", "alpha");
  q.saveFilter(db, ME, "Beta things", "beta");
});
afterEach(() => closeDatabase(db));
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const twoHoursAgo = () => new Date(Date.now() - 2.5 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");   // 2h30 → posts at 1h and 2h are new
const mount = async (size = { columns: 140, rows: 32 }, extra: Partial<React.ComponentProps<typeof App>> = {}) => {
  const s = mountScreen(<App db={db} userId={ME} lastTuiAt={twoHoursAgo()} {...extra} />, size);
  // The loading splash hands over after ~2 s. Keep that wait (Home's lines settle within it), and under a
  // loaded full-suite run, where the splash can hand over later, keep waiting until Home is actually up.
  await sleep(1200);
  const end = Date.now() + 6000;
  const up = () => s.lastFrame().includes("j/k move");   // Home's footer; the 80-column strip shows keys only, no "P Posts"
  while (!up() && Date.now() < end) await sleep(50);
  if (!up()) return s;
  await sleep(100);
  return s;
};
const header = (s: ReturnType<typeof mountScreen>) => s.lastFrame().split("\n")[0];
const footer = (s: ReturnType<typeof mountScreen>) => s.lastFrame().split("\n").pop()!;
// The selected row is the line carrying the inverse attribute in the raw frame.
const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\]8;;.*?\x07/g;
const selected = (s: ReturnType<typeof mountScreen>) => (s.lastFrameRaw().split("\n").find(l => l.includes("\x1b[7m")) ?? "").replace(ANSI, "").trim();

test("home shows the summary header, the strip, Newest since the last TUI session, unread posts and the status lines", async () => {
  const s = await mount();
  const f = s.lastFrame();
  expect(header(s)).toMatch(/Bubo Reader\s+6 unread · 1 starred · 2 feeds · refreshed 14m ago/);
  for (const k of ["P Posts", "T Starred", "F Feeds", "S Search", ", Settings", "? Help", "1 Alpha things 4", "2 Beta things 2"]) expect(f).toContain(k);
  expect(f).toContain("Newest · 2 since last visit (2h ago)");
  expect(selected(s)).toMatch(/1h\s+Alpha post 1/);
  expect(f).toContain("Alpha post 2");
  expect(f).toMatch(/Feeds\s+! B feed \(HTTP 503\)\s+\+ A feed, B feed added this week/);
  expect(f).not.toContain("Posts (6)");
  expect(footer(s)).toContain("q quit");
  expect(footer(s)).not.toContain("S save search");
  await s.unmount();
});

test("m drops the post and the next slides under the cursor", async () => {
  const s = await mount();
  await s.type("m");
  const f = s.lastFrame();
  expect(f).not.toContain("Alpha post 1");
  expect(selected(s)).toMatch(/2h\s+Alpha post 2/);
  expect(header(s)).toContain("5 unread");
  await s.unmount();
});

test("Enter opens the focus reader and Esc returns home with the cursor on the same post", async () => {
  const s = await mount();
  await s.type("j"); await s.type("\r"); await sleep(80);
  expect(s.lastFrame()).toContain("Alpha body 2");
  expect(s.lastFrame()).not.toContain("P Posts");
  await s.type("\x1b"); await sleep(80);
  expect(s.lastFrame()).toContain("P Posts");
  expect(selected(s)).toMatch(/2h\s+Alpha post 2/);
  await s.unmount();
});

test("hotkeys open screens and Esc returns home keeping the selection", async () => {
  const s = await mount();
  await s.type("jj");
  for (const [key, crumb] of [["F", "Feeds"], ["T", "Starred"], ["S", "Search"], [",", "Settings"], ["?", "Help"]] as const) {
    await s.type(key); await sleep(100);
    expect(header(s), key).toContain(`Bubo Reader / ${crumb}`);
    await s.type("\x1b"); await sleep(100);
    if (crumb === "Search") { await s.type("\x1b"); await sleep(60); }
  }
  expect(s.lastFrame()).toContain("P Posts");
  expect(selected(s)).toMatch(/3h\s+Alpha post 3/);
  await s.unmount();
}, 20000);

test("P carries the selection and filter into Posts and Esc brings it back", async () => {
  const s = await mount();
  await s.type("/alpha\r"); await s.type("jj");
  await s.type("P"); await sleep(120);
  expect(header(s)).toContain("Bubo Reader / Posts");
  expect(s.lastFrame()).toContain("/ alpha");
  expect(s.lastFrame()).toMatch(/│\s+★ Alpha post 3/);          // the article pane shows the carried selection (post 3 is starred)
  await s.type("j");
  expect(s.lastFrame()).toMatch(/│\s+Alpha post 4/);
  await s.type("\x1b"); await sleep(60);     // clears the filter in Posts; the cursor stays on the same post
  expect(s.lastFrame()).toMatch(/│\s+Alpha post 4/);
  await s.type("\x1b"); await sleep(100);    // back home
  expect(s.lastFrame()).toContain("P Posts");
  expect(s.lastFrame()).not.toContain("/ alpha");
  expect(selected(s)).toMatch(/4h\s+Alpha post 4/);
  await s.unmount();
});

test("a digit opens that saved search on its results", async () => {
  const s = await mount();
  await s.type("2"); await sleep(120);
  expect(header(s)).toContain("Bubo Reader / Saved / Beta things");
  expect(s.lastFrame()).toContain("Beta post 1");
  expect(s.lastFrame()).not.toContain("Alpha post 1");
  await s.unmount();
});

test("0 is on the strip whenever there is a saved search, and opens the whole list", async () => {
  const s = await mount();
  expect(s.lastFrame()).toMatch(/0 all saved/);
  await s.type("0"); await sleep(120);
  expect(header(s)).toContain("Saved");
  await s.unmount();
});

test("the 0 entry is whole at every width: 'all saved', '+N' or the bare key, never cut off", async () => {
  for (const columns of [150, 134, 132, 130, 126, 112, 92]) {
    const s = await mount({ columns, rows: 32 });
    if (process.env.BUBO_DEBUG_STRIP) console.log("STRIP", columns, JSON.stringify(s.lastFrame().split("\n")[2]));
    const strip = s.lastFrame().split("\n")[2]!.trimEnd();
    expect(strip, `${columns} columns: ${strip}`).toMatch(/ 0 all saved$| 0 \+\d+$| 0$/);
    await s.unmount();
  }
}, 30000);

test("Feeds names each key once in its footer", async () => {
  const s = await mount({ columns: 180, rows: 32 });
  await s.type("F"); await sleep(150);
  const footer = s.lastFrame().split("\n").at(-1)!;
  expect(footer).toContain("^d/^u ½ page");
  expect(footer.split("^d/^u").length - 1).toBe(1);
  await s.unmount();
});

test("the strip is one row with nine filters and +N", async () => {
  for (let i = 3; i <= 11; i++) q.saveFilter(db, ME, `Filter ${i}`, `f${i}`);
  const s = await mount({ columns: 260, rows: 32 });
  const strip = s.lastFrame().split("\n")[2];
  expect(strip).toContain("9 Filter 9");
  expect(strip).toContain("+2");
  expect(strip).not.toContain("Filter 10");
  expect(s.lastFrame().split("\n")[3]).not.toContain("Filter");
  await s.unmount();
});

test("home drops the status lines before headlines at 24 rows", async () => {
  const s = await mount({ columns: 100, rows: 24 });
  const f = s.lastFrame();
  expect(f).not.toContain("added this week");
  expect(f).toContain("Alpha post 1"); expect(f).toContain("Alpha post 2"); expect(f).toContain("Alpha post 3");
  expect(f.split("\n").length).toBeLessThanOrEqual(24);
  expect(footer(s)).toContain("q quit");
  await s.unmount();
});

test("empty state", async () => {
  for (const id of ids) q.setRead(db, ME, id, true);
  const s = await mount();
  expect(s.lastFrame()).toContain("Nothing new. 6 read posts in Posts.");
  expect(s.lastFrame()).toContain("P Posts");
  await s.unmount();
});

test("the new-key notice shows under the strip in place of the Newest line", async () => {
  const s = await mount(undefined, { notice: "A new key opened this account on 2026-11-14. Settings → Keys to review." });
  const f = s.lastFrame();
  expect(f).toContain("A new key opened this account on 2026-11-14. Settings → Keys to review.");
  expect(f).not.toContain("Newest ·");
  await s.unmount();
});

test("q quits from home; q inside Posts does nothing; Esc on home does nothing", async () => {
  let exited = false;
  const s = await mount(undefined, {});
  s.app.waitUntilExit().then(() => { exited = true; });
  await s.type("P"); await sleep(100);
  await s.type("q"); await sleep(60);
  expect(exited).toBe(false);
  expect(header(s)).toContain("/ Posts");
  await s.type("\x1b"); await sleep(100);
  await s.type("\x1b"); await sleep(60);
  expect(s.lastFrame()).toContain("P Posts");
  await s.type("q"); await sleep(100);
  expect(exited).toBe(true);
});

test("the strip is clickable with the mouse", async () => {
  q.setUserSetting(db, ME, "mouse", "on");
  const s = await mount();
  const strip = s.lastFrame().split("\n")[2];
  const col = strip.indexOf("F Feeds") + 2;
  await s.raw(`\x1b[<0;${col + 1};3M`);
  await sleep(100);
  expect(header(s)).toContain("Bubo Reader / Feeds");
  await s.unmount();
});

test("P opens Posts on the same post even when Home shows read posts too (hand-off by post id, not index)", async () => {
  q.setRead(db, ME, ids[0], true);
  const s = await mount();
  await s.type("r"); await sleep(60);                     // all six, newest first: post 1 (read), post 2, …
  await s.type("j");
  expect(selected(s)).toMatch(/Alpha post 2/);
  await s.type("P"); await sleep(120);
  expect(s.lastFrame()).toMatch(/│\s+Alpha post 2/);     // not post 3, which is index 1 of the unread list
  await s.unmount();
});

test("Esc from Posts returns Home with the cursor visible after moving far down", async () => {
  const c = q.addFeed(db, ME, "https://c.example/feed", "C feed", null);
  q.upsertFeedItems(db, c, Array.from({ length: 40 }, (_, i) => ({ guid: `c${i}`, title: `Gamma post ${i}`, link: `https://c.example/${i}`, content: "<p>g</p>", summary: "", pubDate: new Date(Date.now() - (20 + i) * 3_600_000).toISOString(), author: null, imageUrl: null })));
  const s = await mount();
  await s.type("P"); await sleep(120);
  for (let i = 0; i < 25; i++) await s.type("j");
  const inPosts = selected(s).match(/Gamma post \d+/)?.[0];
  expect(inPosts).toBeDefined();
  await s.type("\x1b"); await sleep(120);
  expect(s.lastFrame()).toContain("P Posts");
  expect(selected(s)).toContain(inPosts!);        // the same post, selected and on screen
  await s.unmount();
}, 20000);

test("at 80 columns the strip still ends in +N and keeps every screen", async () => {
  for (let i = 3; i <= 12; i++) q.saveFilter(db, ME, `Filter ${i}`, `f${i}`);
  const s = await mount({ columns: 80, rows: 32 });
  const strip = s.lastFrame().split("\n")[2];
  expect(strip.length).toBeLessThanOrEqual(80);
  expect(strip).toMatch(/\+\d+\s*$/);
  for (const k of ["P", "T", "F", "S", ",", "?"]) expect(strip).toMatch(new RegExp(`(^|\\s)\\${k}(\\s|$)`));
  await s.unmount();
});

// Reconnecting after a drained deploy: the update notice and the resume row.
test("a resume post that is already read appears as Home's first row with the cursor on it, and the update notice says so", async () => {
  const { VERSION } = await import("../version");
  const { updateNotice } = await import("../drain");
  const X = ids[3];   // Alpha post 4, read: Home's unread list would not show it
  q.setRead(db, ME, X, true, { opened: false });
  q.setResumePost(db, ME, X);
  db.run("UPDATE users SET last_version = '0.16.2' WHERE id = ?", [ME]);
  const resumePostId = q.takeResumePost(db, ME);
  const prev = q.readAndStampVersion(db, ME, VERSION);
  expect(prev).toBe("0.16.2");
  const s = await mount({ columns: 140, rows: 32 }, { notice: updateNotice(VERSION, true), resumePostId });
  const f = s.lastFrame();
  expect(f).toContain(`Bubo updated to ${VERSION} while you were away. Enter picks up where you left off.`);
  expect(selected(s)).toMatch(/Alpha post 4/);
  const rows = f.split("\n").filter(l => /Alpha post|Beta post/.test(l));
  expect(rows[0]).toContain("Alpha post 4");
  expect(rows.filter(l => l.includes("Alpha post 4")).length).toBe(1);
  await s.unmount();
});

test("a resume post that no longer exists: no row, notice without the second sentence", async () => {   // Review Focus 3
  const { VERSION } = await import("../version");
  const { updateNotice } = await import("../drain");
  const s = await mount({ columns: 140, rows: 32 }, { notice: updateNotice(VERSION, false), resumePostId: 999999 });
  const f = s.lastFrame();
  expect(f).toContain(`Bubo updated to ${VERSION} while you were away.`);
  expect(f).not.toContain("Enter picks up");
  expect(selected(s)).toMatch(/Alpha post 1/);
  await s.unmount();
});

test("the new-key notice wins over the update notice", async () => {
  const { startupNotice } = await import("../drain");
  expect(startupNotice("A new key opened this account.", "Bubo updated to 0.17.0 while you were away.")).toBe("A new key opened this account.");
  expect(startupNotice(null, "Bubo updated to 0.17.0 while you were away.")).toBe("Bubo updated to 0.17.0 while you were away.");
  expect(startupNotice(null, null)).toBeUndefined();
});

test("the resume post takes the cursor once: after moving on and visiting Settings, Home comes back where the reader left it", async () => {
  const { updateNotice } = await import("../drain");
  const { VERSION } = await import("../version");
  const X = ids[3];
  q.setRead(db, ME, X, true, { opened: false });
  const s = await mount({ columns: 140, rows: 32 }, { notice: updateNotice(VERSION, true), resumePostId: X });
  expect(selected(s)).toMatch(/Alpha post 4/);
  await s.type("j");
  expect(selected(s)).toMatch(/Alpha post 1/);
  await s.type(",");
  expect(s.lastFrame()).toContain("Settings");
  await s.type("\x1b");
  await sleep(150);
  expect(selected(s)).toMatch(/Alpha post 1/);
  await s.unmount();
});
