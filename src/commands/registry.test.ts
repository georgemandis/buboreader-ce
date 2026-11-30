import { test, expect } from "bun:test";
import { LOCAL_CONTEXT } from "../edition/context";
import { commandTree, allCommands, findCommand, type Command, type Values } from "./registry";
import { runnableCommands } from "./runnable";

test("the core tree lists commands in the order the command line names them", () => {
  expect(commandTree(LOCAL_CONTEXT).map(c => c.name).join(", "))
    .toBe("add, remove, list, update, import, export, epub, html, crosspoint, search, posts, read, mark, star, stats, whatsnew, agents, help, completions");
});

test("hidden commands are never in the tree", () => {
  expect(commandTree(LOCAL_CONTEXT).some(c => c.name === "__complete")).toBe(false);
  expect(allCommands().some(c => c.name === "__complete")).toBe(true);
});

test("every command that runs on its own has a handler", () => {
  // Hidden ones are answered before dispatch, answeredElsewhere ones by another program, groups by their subcommands.
  const missing: string[] = [];
  const walk = (c: Command, path: string) => {
    if (c.hidden || c.answeredElsewhere) return;
    if (!c.subcommands?.length && !c.run) missing.push(path);
    c.subcommands?.forEach(s => walk(s, `${path} ${s.name}`));
  };
  runnableCommands().forEach(c => walk(c, c.name));
  expect(missing).toEqual([]);
});

test("every handler is attached to a command: none names a path the tree does not have", async () => {
  const { CORE_HANDLERS } = await import("./core-handlers");
  const { editionHandlers } = await import("../edition/command-handlers");
  const paths = new Set<string>();
  const walk = (c: Command, path: string) => { paths.add(path); c.subcommands?.forEach(s => walk(s, `${path} ${s.name}`)); };
  allCommands().forEach(c => walk(c, c.name));
  expect(Object.keys({ ...CORE_HANDLERS, ...editionHandlers() }).filter(p => !paths.has(p))).toEqual([]);
});

test("the tree a Tab press reads is words only: no command in it carries a handler", () => {
  const withRun: string[] = [];
  const walk = (c: Command, path: string) => { if (c.run) withRun.push(path); c.subcommands?.forEach(s => walk(s, `${path} ${s.name}`)); };
  allCommands().forEach(c => walk(c, c.name));
  expect(withRun).toEqual([]);
});

test("no field holds a tab or a newline", () => {
  const bad: string[] = [];
  const check = (where: string, s: string | undefined) => { if (s !== undefined && /[\t\n\r]/.test(s)) bad.push(`${where}: ${JSON.stringify(s)}`); };
  const values = (where: string, v: Values | undefined) => { if (Array.isArray(v)) v.forEach(x => check(where, x)); else if (v) check(where, (v as { live: string }).live); };
  const walk = (c: Command, path: string) => {
    check(path, c.name); check(path, c.summary);
    for (const a of c.args ?? []) { check(`${path} arg`, a.name); values(`${path} arg ${a.name}`, a.values); }
    for (const f of c.flags ?? []) { check(`${path} flag`, f.name); check(`${path} ${f.name}`, f.value); check(`${path} ${f.name}`, f.summary); values(`${path} ${f.name}`, f.values); }
    for (const s of c.subcommands ?? []) walk(s, `${path} ${s.name}`);
  };
  allCommands().forEach(c => walk(c, c.name));
  expect(bad).toEqual([]);
});

test("findCommand walks subcommands", () => {
  expect(findCommand(commandTree(LOCAL_CONTEXT), ["posts"])?.flags?.map(f => f.name)).toContain("--feed");
  expect(findCommand(commandTree(LOCAL_CONTEXT), ["nope"])).toBeUndefined();
});
