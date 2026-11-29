import type { Database } from "bun:sqlite";
import type { SessionContext } from "../edition/context";
import { editionCommands } from "../edition/commands";
import { CORE_COMMANDS } from "./core";

// One description of every command the command line answers. The "Available:"
// list, `help` and the shell completions are all read from it.

export interface Candidate { value: string; description?: string }
export type ValueLookup = (db: Database, userId: string, ctx: SessionContext, partial: string) => Candidate[];
/** A fixed list, or the name of a live lookup. */
export type Values = readonly string[] | { live: string };
export interface Arg { name: string; optional?: boolean; repeat?: boolean; values?: Values }
/** `name` includes the dashes ("--feed"). A flag takes a value when `value` or `values` is set. */
export interface Flag { name: string; value?: string; values?: Values; summary?: string }
export interface Command {
  name: string; summary: string;
  args?: Arg[]; flags?: Flag[]; subcommands?: Command[];
  visible?: (ctx: SessionContext) => boolean;   // absent = everyone
  answeredElsewhere?: boolean;                  // listed, but another program answers it
  hidden?: boolean;                             // never listed anywhere (__complete)
}

/** Every command regardless of visibility, hidden included. For tests and dispatch checks. */
export function allCommands(): Command[] {
  return [...CORE_COMMANDS, ...editionCommands()];
}

function prune(commands: Command[], ctx: SessionContext): Command[] {
  return commands
    .filter(c => !c.hidden && (c.visible?.(ctx) ?? true))
    .map(c => c.subcommands ? { ...c, subcommands: prune(c.subcommands, ctx) } : c);
}

/** Core commands then the edition's, pruned to what ctx may see (recursively), hidden ones dropped. */
export function commandTree(ctx: SessionContext): Command[] {
  return prune(allCommands(), ctx);
}

export function findCommand(tree: Command[], path: string[]): Command | undefined {
  let level = tree;
  let found: Command | undefined;
  for (const name of path) {
    found = level.find(c => c.name === name);
    if (!found) return undefined;
    level = found.subcommands ?? [];
  }
  return found;
}
