// What the entry points load the moment they start (see the note at the top of tui.tsx).
import { test, expect } from "bun:test";
import { resolve } from "path";
import { loadedAtStart, reachable, HEAVY, RUNS_COMMANDS } from "../commands/startup-graph.test-util";

const SRC = resolve(import.meta.dir, "..");

test("the entry point loads nothing heavy before it knows what it was asked for", () => {
  const loaded = loadedAtStart(SRC, "tui.tsx");
  expect(loaded).toContain("db/database.ts");
  expect(loaded.filter(HEAVY)).toEqual([]);
});

// A compiled binary carries every module its entry can reach, dynamic imports
// included, so the Tab-completion binary must not be able to reach a command's code.
test("the Tab-completion binary can reach nothing heavy and no command's code", () => {
  const loaded = reachable(SRC, "complete-entry.ts");
  expect(loaded).toContain("commands/run-complete.ts");
  expect(loaded.filter(m => HEAVY(m) || RUNS_COMMANDS(m))).toEqual([]);
  expect(reachable(SRC, "commands/dispatch.ts")).toContain("commands/handlers/exports.ts");   // the check can fail
});
