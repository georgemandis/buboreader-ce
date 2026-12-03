import type { Database } from "bun:sqlite";
import type { SessionContext } from "../edition/context";
import { editionCommands, type CliOutput, type CommandContext } from "../edition/commands";
import { CORE_COMMANDS } from "./core";

// One description of every command the command line answers. The "Available:"
// list, `help` and the shell completions are all read from it.

export interface Candidate { value: string; description?: string }
export type ValueLookup = (db: Database, userId: string, ctx: SessionContext, partial: string) => Candidate[];
/** A fixed list, or the name of a live lookup. */
export type Values = readonly string[] | { live: string };
/** A fixed list of `values` is the whole set: the parser refuses any other word (parse.ts), unless
 *  `suggestOnly` marks it as what Tab offers, with the handler taking other words too. A live lookup is never checked. */
export interface Arg { name: string; optional?: boolean; repeat?: boolean; values?: Values; suggestOnly?: boolean }
/** `name` includes the dashes ("--feed"). A flag takes a value when `value` or `values` is set.
 *  `repeat`: may be given more than once; every value is kept, in order. `values` and `suggestOnly` as for Arg. */
export interface Flag {
  name: string; value?: string; values?: Values; suggestOnly?: boolean; summary?: string; repeat?: boolean;
  /** With this flag on the line, the command's positionals mean these instead (bulk mode: `--from -`).
   *  Tab reads them (complete.ts, and the shell scripts from their data: script-data.ts); the handler reads its words itself. */
  argsWhenGiven?: Arg[];
}

/** One command as the dispatcher hands it to its handler, the words already parsed (parse.ts). */
export interface Invocation {
  db: Database; userId: string; ctx: CommandContext;
  args: string[];                                      // positionals, in order
  flags: Record<string, string | true | string[]>;     // by flag name with dashes; string[] only for repeat flags
  path: string[];                                      // e.g. ["keys", "remove"]
  command: Command;
  stdin?: string; stdinBytes?: Uint8Array;
}
export type Handler = (inv: Invocation) => CliOutput | Promise<CliOutput>;

export interface Command {
  name: string; summary: string;
  args?: Arg[]; flags?: Flag[]; subcommands?: Command[];
  visible?: (ctx: SessionContext) => boolean;   // absent = everyone
  answeredElsewhere?: boolean;                  // listed, but another program answers it
  hidden?: boolean;                             // never listed anywhere (__complete)
  run?: Handler;                                // what the command does (dispatch.ts)
  hint?: string;                                // printed under the usage line when the words do not fit
  refusal?: string;                             // what a key that cannot see the command gets instead of "unknown";
                                                // for an answeredElsewhere one, what this binary says if it is reached anyway
}

/** Every command regardless of visibility, hidden included: the words only, no `run`
 *  (runnable.ts attaches those for the dispatcher, so a Tab press loads no handler). */
export function allCommands(): Command[] {
  return [...CORE_COMMANDS, ...editionCommands()];
}

function prune(commands: Command[], ctx: SessionContext): Command[] {
  return commands
    .filter(c => !c.hidden && (c.visible?.(ctx) ?? true))
    .map(c => c.subcommands ? { ...c, subcommands: prune(c.subcommands, ctx) } : c);
}

/** Core commands then the edition's (or `tree`), pruned to what ctx may see (recursively), hidden ones dropped. */
export function commandTree(ctx: SessionContext, tree: Command[] = allCommands()): Command[] {
  return prune(tree, ctx);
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
