import type { SessionContext } from "../edition/context";
import type { Denied } from "../edition/commands";
import { remoteCommand } from "../edition/identity";
import { commandTree, findCommand, type Command } from "./registry";

// `help`: the command tree, read aloud.

/** "Usage: posts [--all] [--starred] [--feed <address or name>] [--limit <N>] [--json]" */
export function usageLine(path: string[], c: Command): string {
  const parts = ["Usage:", ...path];
  if (c.subcommands?.length && !c.args?.length) parts.push("<command>");
  for (const a of c.args ?? []) {
    if (a.optional) parts.push(a.repeat ? `[${a.name}…]` : `[${a.name}]`);
    else parts.push(a.repeat ? `<${a.name}>…` : `<${a.name}>`);
  }
  for (const f of c.flags ?? []) {
    const takesValue = f.value !== undefined || f.values !== undefined;
    parts.push(takesValue ? `[${f.name} <${f.value ?? "value"}>]` : `[${f.name}]`);
  }
  return parts.join(" ");
}

function table(rows: [string, string][]): string[] {
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows.map(([name, summary]) => `${name.padEnd(width)}  ${summary}`.trimEnd());
}

/** No args: every visible command with its summary. With a command path: its usage line, flags and subcommands. Unknown path → Denied naming it. */
export function cmdHelp(ctx: SessionContext, args: string[]): string | Denied {
  const tree = commandTree(ctx);
  if (args.length === 0) {
    return [...table(tree.map(c => [c.name, c.summary])), "", `More about one: ${remoteCommand("help <command>")}`].join("\n");
  }
  const c = findCommand(tree, args);
  if (!c) return { denied: `No such command: ${args.join(" ")}` };
  const out = [usageLine(args, c), c.summary];
  if (c.flags?.length) {
    out.push("", "Flags:");
    out.push(...table(c.flags.map(f => [f.value !== undefined || f.values ? `${f.name} <${f.value ?? "value"}>` : f.name, f.summary ?? ""])).map(l => `  ${l}`));
  }
  if (c.subcommands?.length) {
    out.push("", "Commands:");
    out.push(...table(c.subcommands.map(s => [s.name, s.summary])).map(l => `  ${l}`));
  }
  return out.join("\n");
}
