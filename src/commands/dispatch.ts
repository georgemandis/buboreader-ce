import type { Database } from "bun:sqlite";
import type { CliOutput, CommandContext } from "../edition/commands";
import type { Command } from "./registry";
import { runnableCommands } from "./runnable";
import { parseWords, usageRefusal } from "./parse";

// One way in for every command: find it in the registry, check the key may
// see it, read its words against its shape, run it.

const canSee = (c: Command, ctx: CommandContext) => !c.hidden && (c.visible?.(ctx) ?? true);
const unknown = (name: string, tree: Command[], ctx: CommandContext) =>
  ({ denied: `Unknown command: ${name}\nAvailable: ${tree.filter(x => canSee(x, ctx)).map(x => x.name).join(", ")}` });

/** The command as this key sees it: its usage line never marks subcommands the key cannot see. */
const asSeen = (c: Command, ctx: CommandContext): Command =>
  c.subcommands ? { ...c, subcommands: c.subcommands.filter(s => canSee(s, ctx)) } : c;

/** Where the first word that is not a flag of `c` (or a flag's value) sits in `words`; -1 if none before a bare `--`. */
function firstNonFlag(c: Command, words: string[]): number {
  for (let j = 0; j < words.length; j++) {
    const w = words[j]!;
    if (w === "--") return -1;
    if (!w.startsWith("--")) return j;
    const f = c.flags?.find(f => f.name === w);   // the space form of a value flag takes the next word with it
    if (f && (f.value !== undefined || f.values !== undefined)) j++;
  }
  return -1;
}

/**
 * Walks the tree from the top, taking the first word that is not a flag as a
 * subcommand while it names one this key can see. A command the key cannot see is not there,
 * unless it has a `refusal`, which is returned instead (nothing under it runs).
 * `tree` is a test seam; everything else takes the registry's.
 */
export async function dispatch(db: Database, userId: string, words: string[], ctx: CommandContext, stdin?: string, stdinBytes?: Uint8Array, tree: Command[] = runnableCommands()): Promise<CliOutput> {
  const first = words[0] ?? "";
  let c = tree.find(x => x.name === first);
  if (c && !canSee(c, ctx)) {
    if (c.refusal !== undefined) return { denied: c.refusal };
    c = undefined;
  }
  if (!c) return unknown(first, tree, ctx);

  const path = [c.name];
  let rest = words.slice(1);
  while (c.subcommands?.length) {
    // The subcommand is the first word that is not a flag, as Tab reads it
    // (complete.ts and the scripts): `completions --as x install` is install.
    // Flags met on the way are kept, and read against the subcommand.
    const at = firstNonFlag(c, rest);
    const sub: Command | undefined = at === -1 ? undefined : c.subcommands.find(x => x.name === rest[at]);
    if (!sub) break;
    if (!canSee(sub, ctx)) {
      if (sub.refusal !== undefined) return { denied: sub.refusal };
      break;
    }
    c = sub;
    path.push(sub.name);
    rest = [...rest.slice(0, at), ...rest.slice(at + 1)];
  }

  // Listed here so help and Tab know it, but another program answers it: its refusal says so, or it is not here.
  if (c.answeredElsewhere) return c.refusal !== undefined ? { denied: c.refusal } : unknown(first, tree, ctx);
  const seen = asSeen(c, ctx);
  if (!seen.run) return usageRefusal(path, seen);

  const parsed = parseWords(seen, rest);
  if ("error" in parsed) return usageRefusal(path, seen, parsed.error);
  return seen.run({ db, userId, ctx, args: parsed.args, flags: parsed.flags, path, command: seen, stdin, stdinBytes });
}
