// A session keeps itself current with accounts without ever holding up the screen.
import { test, expect } from "bun:test";
import React from "react";
import { Text } from "ink";
import { Database } from "bun:sqlite";
import { mountScreen } from "../test/ink-harness";
import { LOCAL_CONTEXT } from "../edition/context";
import type { AccountNews } from "../edition/accounts";
import { useAccountSync, type AccountSyncDeps } from "./use-account-sync";

const db = null as unknown as Database;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

function fake(every = 60_000) {
  const pending: ((n: AccountNews) => void)[] = []; let asked = 0;
  const answers: string[] = [];
  const deps: AccountSyncDeps = {
    every,
    sync: () => { asked++; return new Promise(res => pending.push(res)); },
    answer: (_d, _u, _c, into, choice) => { answers.push(`${choice}→${into}`); if (choice === "keep-key") throw new Error("That choice no longer applies."); return { accountId: into }; },
  };
  return { deps, answers, asked: () => asked, say: (n: AccountNews) => pending.shift()!(n) };
}
function Probe({ deps, enabled = true, moved }: { deps: AccountSyncDeps; enabled?: boolean; moved: string[] }) {
  const a = useAccountSync(db, "u", LOCAL_CONTEXT, enabled, (id, notice) => moved.push(`${id}|${notice}`), deps);
  React.useEffect(() => { (globalThis as any).__answer = a.answer; (globalThis as any).__later = a.later; });
  return <Text>{`painted question=${a.question ? a.question.into : "-"} notice=${a.notice ?? "-"}`}</Text>;
}

test("the screen is painted before the hub has answered, and nothing is asked when not enabled", async () => {
  const f = fake(); const moved: string[] = [];
  const s = mountScreen(<Probe deps={f.deps} moved={moved} />, { columns: 120, rows: 4 });
  await sleep(30);
  expect(s.lastFrame()).toContain("painted question=- notice=-");
  expect(f.asked()).toBe(1);
  await s.unmount();
  const g = fake();
  const t = mountScreen(<Probe deps={g.deps} enabled={false} moved={[]} />, { columns: 120, rows: 4 });
  await sleep(30); expect(g.asked()).toBe(0);
  await t.unmount();
});

test("a line to show, a move to another account, and a question", async () => {
  const f = fake(); const moved: string[] = [];
  const s = mountScreen(<Probe deps={f.deps} moved={moved} />, { columns: 120, rows: 4 });
  await sleep(30);
  f.say({ kind: "notice", notice: "Disconnected." }); await sleep(30);
  expect(s.lastFrame()).toContain("notice=Disconnected.");
  await s.unmount();

  const g = fake(); const t = mountScreen(<Probe deps={g.deps} moved={moved} />, { columns: 120, rows: 4 });
  await sleep(30); g.say({ kind: "moved", accountId: "acct", notice: "Now opens your account." }); await sleep(30);
  expect(moved).toEqual(["acct|Now opens your account."]);
  await t.unmount();

  const h = fake(); const u = mountScreen(<Probe deps={h.deps} moved={moved} />, { columns: 120, rows: 4 });
  await sleep(30); h.say({ kind: "choose", into: "acct2" }); await sleep(30);
  expect(u.lastFrame()).toContain("question=acct2");
  await u.unmount();
});

test("an answer is carried out and the session moves; 'later' drops the question and changes nothing", async () => {
  const f = fake(); const moved: string[] = [];
  const s = mountScreen(<Probe deps={f.deps} moved={moved} />, { columns: 160, rows: 4 });
  await sleep(30); f.say({ kind: "choose", into: "acct" }); await sleep(30);
  (globalThis as any).__later(); await sleep(30);
  expect(s.lastFrame()).toContain("question=-");
  expect(f.answers).toEqual([]); expect(moved).toEqual([]);
  await s.unmount();

  const g = fake(); const t = mountScreen(<Probe deps={g.deps} moved={moved} />, { columns: 160, rows: 4 });
  await sleep(30); g.say({ kind: "choose", into: "acct" }); await sleep(30);
  (globalThis as any).__answer("merge"); await sleep(30);
  expect(g.answers).toEqual(["merge→acct"]);
  expect(moved).toEqual(["acct|Merged. Everything from both is here."]);
  await t.unmount();
});

test("an answer that can no longer be carried out says so and changes nothing", async () => {
  const f = fake(); const moved: string[] = [];
  const s = mountScreen(<Probe deps={f.deps} moved={moved} />, { columns: 160, rows: 4 });
  await sleep(30); f.say({ kind: "choose", into: "acct" }); await sleep(30);
  (globalThis as any).__answer("keep-key"); await sleep(30);
  expect(moved).toEqual([]);
  expect(s.lastFrame()).toContain("question=- notice=That could not be done just now. Nothing was changed.");
  await s.unmount();
});

test("asked again on a timer, and a hub that fails is silence", async () => {
  const f = fake(60); const moved: string[] = [];
  f.deps.sync = (() => { let n = 0; return () => { n++; (f as any).n = n; return n === 1 ? Promise.reject(new Error("down")) : new Promise(() => {}); }; })();
  const s = mountScreen(<Probe deps={f.deps} moved={moved} />, { columns: 120, rows: 4 });
  await sleep(200);
  expect((f as any).n).toBeGreaterThanOrEqual(2);
  expect(s.lastFrame()).toContain("painted question=- notice=-");
  await s.unmount();
});
