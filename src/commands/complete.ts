import type { Database } from "bun:sqlite";
import type { SessionContext } from "../edition/context";
import { commandTree, findCommand, type Arg, type Command, type Values } from "./registry";
import { valueLookups } from "./values";
import { scriptData, commandDigest } from "./script-data";

// `__complete <words…>`: what the server alone can finish for a Tab press.

/** words = everything after `__complete`; the last word is the partial being completed.
 *  The partial travels with a leading "=" (stripped once here: "=" is the empty partial, "=fire" is "fire", "==x" is "=x"),
 *  because the server's word splitter drops an empty quoted word, so an empty partial could never arrive as "".
 *  A last word without the "=" is taken as it stands. Lines of `value` or `value\tdescription`; "" when there is nothing. */
export function complete(db: Database, userId: string, ctx: SessionContext, words: string[]): string {
  try {
    // The digest of the commands this key can see, as its script baked it (the request word is historical).
    if (words.length === 1 && words[0] === "--version") return commandDigest(scriptData(commandTree(ctx)));
    return lookup(db, userId, ctx, words);
  } catch {
    return "";
  }
}

function lookup(db: Database, userId: string, ctx: SessionContext, words: string[]): string {
  if (words.length === 0) return "";
  const tree = commandTree(ctx);
  const last = words[words.length - 1]!;
  const partial = last.startsWith("=") ? last.slice(1) : last;
  const before = words.slice(0, -1);

  let level = tree;
  let command: Command | undefined;
  let positionals = 0;
  let pending: Values | undefined;   // the value list of a flag awaiting its value
  let awaiting = false;
  let argsNow: Arg[] | undefined;    // the positionals as a flag on the line has them mean (argsWhenGiven)

  for (let i = 0; i < before.length; i++) {
    const w = before[i]!;
    if (awaiting) { awaiting = false; pending = undefined; continue; }
    if (w.startsWith("--") || (w.startsWith("-") && w.length > 1 && command?.flags?.some(f => f.name === w))) {
      const eq = w.indexOf("=");
      const flag = command?.flags?.find(f => f.name === (eq === -1 ? w : w.slice(0, eq)));
      if (flag?.argsWhenGiven) argsNow = flag.argsWhenGiven;
      if (flag && eq === -1 && (flag.value !== undefined || flag.values)) { awaiting = true; pending = flag.values; }
      continue;
    }
    const sub = level.find(c => c.name === w);
    if (sub && positionals === 0) { command = sub; level = sub.subcommands ?? []; continue; }
    if (!command) {
      // A word that would name a command which is not visible ends the walk.
      return "";
    }
    positionals++;
  }

  let values: Values | undefined;
  if (awaiting) values = pending;
  else if (command && !partial.startsWith("-")) {
    const args = argsNow ?? command.args ?? [];
    const arg = args[positionals] ?? (args.length && args[args.length - 1]!.repeat ? args[args.length - 1] : undefined);
    values = arg?.values;
  }
  if (!values) return "";
  // A fixed list is the script's to offer from its data, unless a flag changed what the words mean:
  // a script from before its data said so (the "w" rows, script-data.ts) read the words as the
  // command's own and asked here for a live value.
  if (!("live" in values)) return argsNow && !awaiting ? values.filter(v => v.startsWith(partial)).join("\n") : "";
  const fn = valueLookups()[values.live];
  if (!fn) return "";
  return fn(db, userId, ctx, partial).map(c => c.description ? `${c.value}\t${c.description}` : c.value).join("\n");
}
