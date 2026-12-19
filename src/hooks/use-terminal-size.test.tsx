import { test, expect } from "bun:test";
import React from "react";
import { render, Text } from "ink";
import { Writable, PassThrough } from "stream";
import { useTerminalSize, REPAINT_AFTER_MS } from "./use-terminal-size";

function Size() {
  const { columns, rows } = useTerminalSize();
  return <Text>{columns}x{rows}</Text>;
}

/** A fake terminal: what the app wrote, and a resize that is only the event, with no wait after it. */
function mount() {
  const chunks: string[] = [];
  const stdout = Object.assign(new Writable({ write: (c, _e, cb) => { chunks.push(c.toString()); cb(); } }), { columns: 120, rows: 40, isTTY: true });
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  const app = render(<Size />, { stdout: stdout as any, stdin: stdin as any, stderr: stdout as any, patchConsole: false, exitOnCtrlC: false, interactive: true });
  const resize = (columns: number, rows: number) => { Object.assign(stdout, { columns, rows }); stdout.emit("resize"); };
  return { app, resize, output: () => chunks.join("") };
}
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const CLEAR = "\x1b[2J\x1b[H";

test("the window made smaller is cleared and drawn whole once the app has redrawn at the new size", async () => {
  const s = mount();
  await sleep(30);
  s.resize(80, 24);
  await sleep(REPAINT_AFTER_MS + 60);
  expect(s.output()).toContain(CLEAR);
  s.app.unmount();
});

test("the window made larger needs no clear", async () => {
  const s = mount();
  await sleep(30);
  s.resize(160, 50);
  await sleep(REPAINT_AFTER_MS + 60);
  expect(s.output()).not.toContain(CLEAR);
  s.app.unmount();
});

test("made smaller and then larger before the repaint, the screen is still cleared: the old lines are still on it", async () => {
  const s = mount();
  await sleep(30);
  s.resize(80, 24);
  await sleep(20);
  s.resize(110, 37);
  await sleep(REPAINT_AFTER_MS + 60);
  expect(s.output()).toContain(CLEAR);
  expect(s.output().lastIndexOf(CLEAR)).toBeLessThan(s.output().lastIndexOf("110x37"));
  s.app.unmount();
});
