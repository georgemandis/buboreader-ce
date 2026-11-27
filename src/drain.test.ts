// The drain: what a TUI reads when the server is about to restart, and the
// copy a reader sees along the way.
import { test, expect } from "bun:test";
import { mkdtempSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { readDrainFile, countdownLabel, exitLines, updateNotice } from "./drain";
import { remoteCommand } from "./edition/identity";

test("readDrainFile parses version and deadline; null when absent or broken", () => {
  const dir = mkdtempSync(join(tmpdir(), "drain-"));
  expect(readDrainFile(dir)).toBeNull();
  writeFileSync(join(dir, "drain.json"), JSON.stringify({ version: "0.17.0", deadline: "2026-11-22T18:04:00Z" }));
  expect(readDrainFile(dir)).toEqual({ version: "0.17.0", deadline: new Date("2026-11-22T18:04:00Z") });
  writeFileSync(join(dir, "drain.json"), "{nope");
  expect(readDrainFile(dir)).toBeNull();
  writeFileSync(join(dir, "drain.json"), JSON.stringify({ version: "x", deadline: "not a date" }));
  expect(readDrainFile(dir)).toBeNull();
});

test("countdownLabel copy", () => {
  const d = new Date("2026-11-22T18:04:00Z");
  expect(countdownLabel("0.17.0", d, new Date("2026-11-22T18:03:18Z"))).toBe("Updating to 0.17.0 in 0:42");
  expect(countdownLabel("", d, new Date("2026-11-22T18:02:55Z"))).toBe("Updating in 1:05");
  expect(countdownLabel("0.17.0", d, new Date("2026-11-22T18:05:00Z"))).toBe("Updating to 0.17.0 in 0:00");
});

test("exitLines and updateNotice copy", () => {
  expect(exitLines("0.17.0")).toEqual(["Bubo is updating to 0.17.0. Your place is saved.", `Reconnect in about a minute: ${remoteCommand()}`]);
  expect(exitLines("")).toEqual(["Bubo is updating. Your place is saved.", `Reconnect in about a minute: ${remoteCommand()}`]);
  expect(updateNotice("0.17.0", true)).toBe("Bubo updated to 0.17.0 while you were away. Enter picks up where you left off. What's new is in Settings.");
  expect(updateNotice("0.17.0", false)).toBe("Bubo updated to 0.17.0 while you were away. What's new is in Settings.");
});
