import { test, expect } from "bun:test";
import React from "react";
import { mountScreen } from "../test/ink-harness";
import { ChromeProvider } from "./chrome";
import { MergeQuestion } from "./merge-question";

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
const mount = (got: string[]) => mountScreen(<ChromeProvider><MergeQuestion onAnswer={c => got.push(c)} onLater={() => got.push("later")} /></ChromeProvider>, { columns: 100, rows: 20 });

test("says what is going on and offers the three choices", async () => {
  const s = mount([]); await sleep(30);
  const f = s.lastFrame();
  expect(f).toContain("This key has its own feeds, and so does your Less Software account.");
  expect(f).toMatch(/1\s+Merge them \(recommended\)/);
  expect(f).toMatch(/2\s+Keep the account's; drop this key's/);
  expect(f).toMatch(/3\s+Keep this key's; replace the account's/);
  expect(f).toContain("Nothing changes until you choose.");
  await s.unmount();
});

test("1 answers at once; other keys do nothing; Esc is 'later'", async () => {
  const a: string[] = []; const s = mount(a); await sleep(30);
  await s.type("x"); await s.type("j"); await s.type("q"); expect(a).toEqual([]);
  await s.type("1"); expect(a).toEqual(["merge"]);
  await s.unmount();
  // 2 throws this key's feeds away, so it asks once more (found by review: this screen can take over mid-keystroke).
  const b: string[] = []; const t = mount(b); await sleep(30); await t.type("2"); expect(b).toEqual([]);
  expect(t.lastFrame()).toContain("This drops the feeds, stars and saved searches this key has. Are you sure?");
  await t.type("n"); expect(b).toEqual([]); await t.type("2"); await t.type("y"); expect(b).toEqual(["keep-account"]); await t.unmount();
  const c: string[] = []; const u = mount(c); await sleep(30); await u.type("\x1b"); await sleep(30); expect(c).toEqual(["later"]); await u.unmount();
});

test("3 replaces the account's feeds on every computer, so it asks once more", async () => {
  const a: string[] = []; const s = mount(a); await sleep(30);
  await s.type("3");
  expect(a).toEqual([]);
  expect(s.lastFrame()).toContain("This replaces the feeds on every computer that uses your account. Are you sure?");
  await s.type("n"); expect(a).toEqual([]);
  expect(s.lastFrame()).toMatch(/1\s+Merge them/);
  await s.type("3"); await s.type("y"); expect(a).toEqual(["keep-key"]);
  await s.unmount();
});
