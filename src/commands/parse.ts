import type { Denied } from "../edition/commands";
import type { Arg, Command, Flag, Invocation } from "./registry";
import { usageLine, table } from "./help";

// The words after a command, read against the shape the command declares:
// positionals in order, flags by name. One reader for every command.

const takesValue = (f: { value?: string; values?: unknown }) => f.value !== undefined || f.values !== undefined;

/** The closed set a fixed `values` list makes, or undefined: a live lookup, or a list marked suggestOnly. */
const closedSet = (d: Arg | Flag): readonly string[] | undefined => Array.isArray(d.values) && !d.suggestOnly ? d.values : undefined;

/**
 * `--name` is a flag, `--name=value` splits at the first `=`, a value flag takes
 * the next word, a bare `--` ends the flags (and is dropped), everything else is
 * a positional. An empty word ("") is no positional at all, so a required
 * argument given as "" is still missing (an empty flag value needs a value).
 * Flags may come before, between or after positionals. A repeat flag keeps
 * every value in order; any other flag given twice keeps the last.
 * A word outside a fixed list of values (registry.ts) is refused, naming the list.
 * An error's text is the reason line; "" means usage alone (a missing argument).
 */
export function parseWords(c: Command, words: string[]): { args: string[]; flags: Invocation["flags"] } | { error: string } {
  const args: string[] = [];
  const flags: Invocation["flags"] = {};
  let flagsDone = false;
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w === "") continue;
    if (flagsDone || !w.startsWith("--")) { args.push(w); continue; }
    if (w === "--") { flagsDone = true; continue; }
    const eq = w.indexOf("=");
    const name = eq === -1 ? w : w.slice(0, eq);
    const f = c.flags?.find(f => f.name === name);
    if (!f) return { error: `Unknown flag: ${name}` };
    if (!takesValue(f)) {
      if (eq !== -1) return { error: `${name} takes no value` };
      flags[name] = true;
      continue;
    }
    const value = eq !== -1 ? w.slice(eq + 1) : words[++i];
    if (value === undefined || value === "") return { error: `${name} needs a value` };
    const set = closedSet(f);
    if (set && !set.includes(value)) return { error: set.length === 1 ? `${name} takes ${set[0]}` : `${name} takes one of: ${set.join(", ")}` };
    if (f.repeat) {
      const kept = flags[name];
      flags[name] = [...(Array.isArray(kept) ? kept : []), value];
    } else flags[name] = value;
  }

  const declared = c.args ?? [];
  for (let j = 0; j < declared.length; j++) {
    if (!declared[j]!.optional && args.length <= j) return { error: "" };
  }
  if (!declared.some(a => a.repeat) && args.length > declared.length) return { error: `Unexpected: ${args[declared.length]}` };
  for (let j = 0; j < args.length; j++) {
    const d = declared[Math.min(j, declared.length - 1)]!;   // past the last, only a repeating last one takes words
    const set = closedSet(d);
    if (set && !set.includes(args[j]!)) return { error: `${d.name} is one of: ${set.join(", ")}` };
  }
  return { args, flags };
}

/**
 * A usage refusal: the reason (if any), the command's usage line, then its hint (if any), one per line.
 * A command that only groups subcommands (no handler of its own) lists them under the usage line, as
 * `help` does; `c` is the command as the key sees it, so the list holds only what that key may run.
 */
export function usageRefusal(path: string[], c: Command, reason?: string): Denied {
  const subs = c.run ? [] : (c.subcommands ?? []).filter(s => !s.hidden);
  const list = subs.length ? ["Commands:", ...table(subs.map(s => [s.name, s.summary])).map(l => `  ${l}`)] : [];
  return { denied: [reason, usageLine(path, c), ...list, c.hint].filter(Boolean).join("\n") };
}
