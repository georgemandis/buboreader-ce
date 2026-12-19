// An uncaught error must not dump a stack over the reader's terminal and
// vanish. The TUI restores the screen and says one calm line.
import { test, expect } from "bun:test";
import { crashLines, installCrashGuard } from "./crash";

test("crashLines names the error in one line and says how to come back", () => {
  const lines = crashLines(Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY_SNAPSHOT" }), "reader.example");
  expect(lines).toEqual(["Bubo hit an error and had to close: database is locked (SQLITE_BUSY_SNAPSHOT).", "Reconnect: ssh reader.example"]);
  expect(crashLines("boom", null)).toEqual(["Bubo hit an error and had to close: boom.", "Start it again to continue."]);
});

test("installCrashGuard unmounts, restores the terminal, prints the lines once, logs the stack, exits 1", () => {
  const out: string[] = []; const logs: string[] = []; let exits: number[] = []; let unmounts = 0;
  const before = process.listenerCount("uncaughtException");
  const uninstall = installCrashGuard({ host: "reader.example", unmount: () => { unmounts++; }, write: s => out.push(s), exit: c => { exits.push(c); }, log: s => logs.push(s) });
  const handler = process.listeners("uncaughtException").at(-1) as (e: unknown) => void;
  handler(new Error("database is locked"));
  handler(new Error("second"));
  expect(unmounts).toBe(1); expect(exits).toEqual([1]);
  expect(out.join("")).toBe("\x1b[?1049l\x1b[?7h\x1b[?25hBubo hit an error and had to close: database is locked.\nReconnect: ssh reader.example\n");
  expect(logs[0]).toContain("crash: Error: database is locked");
  uninstall();
  expect(process.listenerCount("uncaughtException")).toBe(before);
});
