import { test, expect } from "bun:test";
import { join } from "path";
import { loadedAtStart, reachable, HEAVY, RUNS_COMMANDS } from "./startup-graph.test-util";

const SRC = join(import.meta.dir, "..");

// A Tab press starts a process, and starting it is nearly all a lookup costs:
// the lookup itself takes about a hundredth of a second. This keeps the path
// small. If it fails, something heavy was imported into the completion path;
// load it where it is used instead (see the note at the top of tui.tsx).
test("a Tab press loads none of the reader, the commands or the session hosts", () => {
  const loaded = reachable(SRC, "commands/run-complete.ts");
  expect(loaded).toContain("commands/complete.ts");   // the walk really followed imports
  expect(loaded.filter(m => HEAVY(m) || RUNS_COMMANDS(m))).toEqual([]);
});

test("reading the flags loads next to nothing", () => {
  expect(loadedAtStart(SRC, "cli-flags.ts").filter(m => m !== "cli-flags.ts" && m !== "edition/context.ts" && !m.startsWith("hosted/context"))).toEqual([]);
});
