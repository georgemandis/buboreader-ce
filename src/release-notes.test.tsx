// Release notes: one plain-text file bundled into the binary, shown in
// Settings and over SSH, and published as GitHub releases by the deploy script.
import { test, expect } from "bun:test";
import { parseReleaseNotes, releaseNotes, notesMarkdown, notesText, sectionFor } from "./release-notes";
import { VERSION } from "./version";

test("parses sections, newest first, ignoring the title and comments", () => {
  const got = parseReleaseNotes("# Title\n\n<!-- a\n comment -->\n\n## 1.2.0 — 2026-02-01\n\n- Second thing.\n- Third thing\n  continues here.\n\n## 1.1.0 — 2026-01-01\n\n- First thing.\n");
  expect(got).toEqual([
    { version: "1.2.0", date: "2026-02-01", lines: ["Second thing.", "Third thing continues here."] },
    { version: "1.1.0", date: "2026-01-01", lines: ["First thing."] },
  ]);
});

// An edition cut now and then (CE) may run ahead of its notes between cuts;
// the hosted edition writes its notes with every release (release-notes.hosted.test.tsx).
const NEWEST = () => releaseNotes()[0]!.version;
const num = (v: string) => v.split(".").map(Number).reduce((a, n) => a * 1000 + n, 0);

test("every release has a date and something to say, they are in order, and none is newer than this version", () => {
  const all = releaseNotes();
  expect(num(all[0]!.version)).toBeLessThanOrEqual(num(VERSION));
  for (let i = 0; i < all.length; i++) {
    expect(all[i]!.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(all[i]!.lines.length).toBeGreaterThan(0);
    if (i > 0) expect(num(all[i]!.version)).toBeLessThan(num(all[i - 1]!.version));
  }
});

test("as a page for Settings, as plain text for the command line, and one section for a GitHub release", () => {
  const md = notesMarkdown();
  expect(md).toContain(`## ${NEWEST()}`); expect(md).not.toContain("<!--");
  const text = notesText(2);
  expect(text.split("\n")[0]).toMatch(new RegExp(`^${NEWEST().replace(/\./g, "\\.")}  \\d{4}-\\d{2}-\\d{2}$`));
  expect(text).toMatch(/^  - /m);
  // Each edition has its own notes, and a young one may have a single release.
  const releases = notesText(Infinity).match(/^\d+\.\d+\.\d+  /gm)!.length;
  expect(text.match(/^\d+\.\d+\.\d+  /gm)!.length).toBe(Math.min(2, releases));
  if (releases > 2) expect(notesText(2)).toContain(`Older releases: ${remoteCommand("whatsnew --all")}`);
  expect(notesText(Infinity)).not.toContain("Older releases");
  expect(sectionFor(NEWEST())).toMatch(/^- /);
  expect(sectionFor("0.0.0")).toBeNull();
});

// Where a reader finds them.
import React from "react";
import { openDatabase, closeDatabase } from "./db/database";
import * as q from "./db/queries";
import { runCli } from "./cli";
import { SettingsScreen } from "./screens/settings";
import { ChromeProvider } from "./components/chrome";
import { mountScreen } from "./test/ink-harness";
import { remoteCommand } from "./edition/identity";

test("whatsnew prints the newest releases; --all prints every one", async () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const out = await runCli(db, "u", ["whatsnew"]);
  expect(out).toBe(notesText(5));
  expect(await runCli(db, "u", ["whatsnew", "--all"])).toBe(notesText(Infinity));
  expect(await runCli(db, "u", ["nonsense"])).toContain("whatsnew");      // listed among the commands
  closeDatabase(db);
});

test("Settings has a What's new row that opens the notes, scrolls, and Esc returns to the menu", async () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const s = mountScreen(<ChromeProvider><SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} /></ChromeProvider>, { columns: 100, rows: 30 });
  expect(s.lastFrame()).toContain("What's new");
  for (let i = 0; i < 30 && !/>\s+What's new/.test(s.lastFrame()); i++) await s.type("j");
  expect(s.lastFrame()).toMatch(/>\s+What's new/);
  await s.type("\r");
  expect(s.lastFrame()).toContain(NEWEST()); expect(s.lastFrame()).toContain(releaseNotes()[0]!.lines[0]!.replace(/[`*_]/g, "").slice(0, 30));   // the screen shows the text, not its Markdown
  await s.type("G");
  expect(s.lastFrame()).toContain(releaseNotes().at(-1)!.version);
  await s.type("\x1b");
  expect(s.lastFrame()).toMatch(/>\s+What's new/);
  await s.unmount(); closeDatabase(db);
});
