// What the entry points load the moment they start (see the note at the top of tui.tsx).
import { test, expect } from "bun:test";
import { resolve } from "path";
import { loadedAtStart, HEAVY } from "../commands/startup-graph.test-util";

const SRC = resolve(import.meta.dir, "..");

test("the entry point loads nothing heavy before it knows what it was asked for", () => {
  const loaded = loadedAtStart(SRC, "tui.tsx");
  expect(loaded).toContain("db/database.ts");
  expect(loaded.filter(HEAVY)).toEqual([]);
});

test("the Tab-completion binary loads nothing heavy at all", () => {
  const loaded = loadedAtStart(SRC, "complete-entry.ts");
  expect(loaded).toContain("commands/run-complete.ts");
  expect(loaded.filter(HEAVY)).toEqual([]);
});
