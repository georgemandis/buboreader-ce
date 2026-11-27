// SIGUSR1 with no listener kills a Bun process. The TUI installs no-op
// listeners before anything slow runs, so a drain that lands during startup
// is harmless until useDrain takes over.
import { test, expect } from "bun:test";

test("importing signals-early installs SIGUSR1/SIGUSR2 listeners and the process survives the signal", async () => {
  await import("./signals-early");
  expect(process.listenerCount("SIGUSR1")).toBeGreaterThan(0);
  expect(process.listenerCount("SIGUSR2")).toBeGreaterThan(0);
  process.kill(process.pid, "SIGUSR1");
  await new Promise(r => setTimeout(r, 100));
  expect(true).toBe(true);   // still here
});
