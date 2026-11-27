// Test-only headless Ink harness: fake TTY stdin/stdout so screens can be
// driven with keystrokes and their last rendered frame inspected.
import React from "react";
import { render } from "ink";
import { PassThrough, Writable } from "stream";

const ANSI = /\x1b\[[0-9;?]*[A-Za-z]|\x1b\]8;;.*?\x07|\x1b[()][AB]|\x1b[=>]/g;

// Every mounted app, so a test that fails before its own unmount() cannot
// leave timers polling a closed database into the tests after it.
const live = new Set<{ unmount: () => void }>();
export function unmountAll(): void {
  for (const app of live) { try { app.unmount(); } catch {} }
  live.clear();
}

export function mountScreen(element: React.ReactElement, { columns = 120, rows = 30 } = {}) {
  const chunks: string[] = [];
  const stdout = Object.assign(new Writable({ write: (c, _e, cb) => { chunks.push(c.toString()); cb(); } }),
    { columns, rows, isTTY: true });
  const stdin = Object.assign(new PassThrough(), { isTTY: true, setRawMode: () => {}, ref: () => {}, unref: () => {} });
  const app = render(element, {
    stdout: stdout as any, stdin: stdin as any, stderr: stdout as any,
    exitOnCtrlC: false, patchConsole: false, interactive: true, debug: true,
  });
  const tick = (ms: number) => new Promise<void>(r => setTimeout(r, ms));
  live.add(app);
  return {
    app,
    // Send one key per stdin chunk, like a human typing; Ink delivers each
    // chunk to useInput as a single event. Multi-byte escape sequences are
    // sent whole.
    async type(keys: string) {
      const parts = keys.match(/\x1b\[[0-9;]*[A-Za-z]|[\s\S]/g) ?? [];
      for (const k of parts) { stdin.write(k); await tick(k === "\x1b" ? 60 : 25); }
      await tick(40);
    },
    // Write a raw chunk exactly as given (e.g. several keys coalesced into one
    // packet, as happens with autorepeat over SSH).
    async raw(chunk: string) { stdin.write(chunk); await tick(60); },
    // Everything written to stdout so far, unstripped (escape sequences included).
    output(): string { return chunks.join(""); },
    // The last frame with its escape sequences (inverse marks the selected row).
    lastFrameRaw(): string {
      const isRaw = (c: string) => /^\x1b(7|_G|\]52;|\[\?10|\[>q)/.test(c);
      return [...chunks].reverse().find(c => !isRaw(c)) ?? "";
    },
    lastFrame(): string {
      // debug mode writes the full frame on every render; take the last one,
      // skipping raw writes components make themselves (clipboard OSC 52,
      // positioned image draws, Kitty deletes, mouse mode on/off).
      const isRaw = (c: string) => /^\x1b(7|_G|\]52;|\[\?10|\[>q)/.test(c);
      const last = [...chunks].reverse().find(c => !isRaw(c)) ?? "";
      return last.replace(ANSI, "");
    },
    // Simulate the terminal being resized: update the fake stdout's size and
    // emit the 'resize' event Node/Bun emit on SIGWINCH.
    async resize(nextColumns: number, nextRows: number) {
      (stdout as any).columns = nextColumns; (stdout as any).rows = nextRows;
      stdout.emit("resize"); await tick(80);
    },
    async unmount() { live.delete(app); app.unmount(); await app.waitUntilExit(); },
  };
}
