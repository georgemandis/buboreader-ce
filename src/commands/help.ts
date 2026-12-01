import type { SessionContext } from "../edition/context";
import type { Denied } from "../edition/commands";
import { remoteCommand } from "../edition/identity";
import { commandTree, findCommand, type Command, type Flag, type Invocation } from "./registry";
import { runnableCommands } from "./runnable";

// `help`: the command tree, read aloud.

/** "Usage: posts [--all] [--starred] [--feed <address or name>] [--limit <N>] [--json]" */
export function usageLine(path: string[], c: Command): string {
  const parts = ["Usage:", ...path];
  // A command that also runs on its own takes its subcommand optionally.
  if (c.subcommands?.length && !c.args?.length) parts.push(c.run ? "[command]" : "<command>");
  for (const a of c.args ?? []) {
    if (a.optional) parts.push(a.repeat ? `[${a.name}…]` : `[${a.name}]`);
    else parts.push(a.repeat ? `<${a.name}>…` : `<${a.name}>`);
  }
  for (const f of c.flags ?? []) {
    const takesValue = f.value !== undefined || f.values !== undefined;
    parts.push(takesValue ? `[${f.name} ${valueShown(f)}]` : `[${f.name}]`);
  }
  return parts.join(" ");
}

/** A flag's value as usage and help show it: <placeholder>, or the word itself when a fixed list of one is all it takes. */
function valueShown(f: Flag): string {
  const only = f.value === undefined && Array.isArray(f.values) && f.values.length === 1 ? f.values[0] : undefined;
  return only ?? `<${f.value ?? "value"}>`;
}

/** Rows of name and summary, the names padded to one width. */
export function table(rows: [string, string][]): string[] {
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows.map(([name, summary]) => `${name.padEnd(width)}  ${summary}`.trimEnd());
}

/** No args: every visible command with its summary. With a command path: its usage line, flags and subcommands. Unknown path → Denied naming it. */
export function cmdHelp(ctx: SessionContext, args: string[]): string | Denied {
  const tree = commandTree(ctx, runnableCommands());   // with handlers: a usage line marks what also runs on its own
  if (args.length === 0) {
    return [...table(tree.map(c => [c.name, c.summary])), "", `More about one: ${remoteCommand("help <command>")}`].join("\n");
  }
  const c = findCommand(tree, args);
  if (!c) return { denied: `No such command: ${args.join(" ")}` };
  const out = [usageLine(args, c), c.summary];
  if (c.flags?.length) {
    out.push("", "Flags:");
    out.push(...table(c.flags.map(f => [f.value !== undefined || f.values ? `${f.name} ${valueShown(f)}` : f.name, f.summary ?? ""])).map(l => `  ${l}`));
  }
  if (c.subcommands?.length) {
    out.push("", "Commands:");
    out.push(...table(c.subcommands.map(s => [s.name, s.summary])).map(l => `  ${l}`));
  }
  return out.join("\n");
}

export const runHelp = (inv: Invocation): string | Denied => cmdHelp(inv.ctx, inv.args);
