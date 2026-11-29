import { test, expect } from "bun:test";
import { join } from "path";
import { LOCAL_CONTEXT } from "../edition/context";
import { commandTree, allCommands, findCommand, type Command, type Values } from "./registry";
import { CORE_COMMANDS } from "./core";
import { topLevelCaseLabels } from "./registry.test-util";

test("the core tree lists commands in the order the command line names them", () => {
  expect(commandTree(LOCAL_CONTEXT).map(c => c.name).join(", "))
    .toBe("add, remove, list, update, import, export, epub, html, crosspoint, search, posts, read, mark, star, stats, whatsnew, agents, help, completions");
});

test("hidden commands are never in the tree", () => {
  expect(commandTree(LOCAL_CONTEXT).some(c => c.name === "__complete")).toBe(false);
  expect(allCommands().some(c => c.name === "__complete")).toBe(true);
});

test("every command the dispatcher knows is in the registry, and the reverse", async () => {
  const labels = topLevelCaseLabels(await Bun.file(join(import.meta.dir, "../cli.ts")).text(), "runCli");
  const core = CORE_COMMANDS.filter(c => !c.hidden).map(c => c.name);
  expect(labels.filter(l => !core.includes(l))).toEqual([]);
  expect(core.filter(n => !labels.includes(n))).toEqual([]);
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
