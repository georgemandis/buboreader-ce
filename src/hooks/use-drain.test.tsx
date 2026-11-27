import { test, expect, afterEach, mock } from "bun:test";
import React from "react";
import { Text } from "ink";
import { EventEmitter } from "events";
import { mkdtempSync, writeFileSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { mountScreen, unmountAll } from "../test/ink-harness";
import { useDrain } from "./use-drain";

afterEach(() => unmountAll());

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const dirWith = (deadlineMs: number, version = "0.17.0") => {
  const dir = mkdtempSync(join(tmpdir(), "use-drain-"));
  writeFileSync(join(dir, "drain.json"), JSON.stringify({ version, deadline: new Date(Date.now() + deadlineMs).toISOString() }));
  return dir;
};
function Probe({ dir, signals, onDeadline }: { dir: string; signals: EventEmitter; onDeadline: (v: string) => void }) {
  const label = useDrain({ dir, signals, onDeadline });
  return <Text>{label ?? "idle"}</Text>;
}
const mount = (dir: string, signals: EventEmitter, onDeadline: (v: string) => void) =>
  mountScreen(<Probe dir={dir} signals={signals} onDeadline={onDeadline} />, { columns: 60, rows: 3 });

test("SIGUSR1 starts the countdown from drain.json; the deadline fires onDeadline once; the label ticks", async () => {
  const signals = new EventEmitter(); const onDeadline = mock((_v: string) => {});
  const s = mount(dirWith(1500), signals, onDeadline);
  expect(s.lastFrame()).toContain("idle");
  signals.emit("SIGUSR1");
  await sleep(150);
  expect(s.lastFrame()).toMatch(/Updating to 0\.17\.0 in 0:0[12]/);
  await sleep(2400);
  expect(onDeadline).toHaveBeenCalledTimes(1);
  expect(onDeadline).toHaveBeenCalledWith("0.17.0");
  // The tick that renders 0:00 and this sleep are separate timers; wait for the frame rather than assume their order.
  const end = Date.now() + 1500;
  while (!s.lastFrame().includes("in 0:00") && Date.now() < end) await sleep(50);
  expect(s.lastFrame()).toContain("in 0:00");
});

test("a past deadline fires onDeadline at once and shows 0:00", async () => {   // Review Focus 1
  const signals = new EventEmitter(); const onDeadline = mock((_v: string) => {});
  const s = mount(dirWith(-5000, ""), signals, onDeadline);
  signals.emit("SIGUSR1");
  await sleep(150);
  expect(s.lastFrame()).toContain("Updating in 0:00");
  expect(onDeadline).toHaveBeenCalledTimes(1);
  expect(onDeadline).toHaveBeenCalledWith("");
});

test("a second SIGUSR1 replaces the deadline; onDeadline still fires once", async () => {   // Review Focus 2
  const signals = new EventEmitter(); const onDeadline = mock((_v: string) => {});
  const dir = dirWith(10000);
  const s = mount(dir, signals, onDeadline);
  signals.emit("SIGUSR1");
  await sleep(100);
  expect(s.lastFrame()).toMatch(/in 0:(09|10)/);
  writeFileSync(join(dir, "drain.json"), JSON.stringify({ version: "0.17.1", deadline: new Date(Date.now() + 600).toISOString() }));
  signals.emit("SIGUSR1");
  await sleep(100);
  expect(s.lastFrame()).toMatch(/Updating to 0\.17\.1 in 0:0[01]/);
  await sleep(1500);
  expect(onDeadline).toHaveBeenCalledTimes(1);
  expect(onDeadline).toHaveBeenCalledWith("0.17.1");
});

test("SIGUSR2 clears the label and prevents onDeadline", async () => {
  const signals = new EventEmitter(); const onDeadline = mock((_v: string) => {});
  const s = mount(dirWith(800), signals, onDeadline);
  signals.emit("SIGUSR1");
  await sleep(100);
  expect(s.lastFrame()).toContain("Updating");
  signals.emit("SIGUSR2");
  await sleep(100);
  expect(s.lastFrame()).toContain("idle");
  await sleep(1200);
  expect(onDeadline).not.toHaveBeenCalled();
});

test("a missing drain.json on SIGUSR1 is ignored", async () => {
  const signals = new EventEmitter(); const onDeadline = mock((_v: string) => {});
  const s = mount(mkdtempSync(join(tmpdir(), "use-drain-empty-")), signals, onDeadline);
  signals.emit("SIGUSR1");
  await sleep(100);
  expect(s.lastFrame()).toContain("idle");
  expect(onDeadline).not.toHaveBeenCalled();
});

test("unmounting removes the listeners", async () => {
  const signals = new EventEmitter();
  const s = mount(dirWith(5000), signals, () => {});
  expect(signals.listenerCount("SIGUSR1")).toBe(1);
  await s.unmount();
  expect(signals.listenerCount("SIGUSR1")).toBe(0);
  expect(signals.listenerCount("SIGUSR2")).toBe(0);
});

test("a drain.json already present on mount starts the countdown without a signal", async () => {   // the signal can land before render()
  const signals = new EventEmitter(); const onDeadline = mock((_v: string) => {});
  const s = mount(dirWith(1500), signals, onDeadline);
  await sleep(150);
  expect(s.lastFrame()).toMatch(/Updating to 0\.17\.0 in 0:0[12]/);
});
