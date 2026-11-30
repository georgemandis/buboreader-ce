import { EDITION_BOOLEAN_FLAGS, EDITION_VALUE_FLAGS, type EditionFlags } from "./edition/context";
import type { Denied } from "./edition/commands";

// What the entry point needs before it knows which part of Bubo to load: the
// flags ahead of a command, and two small checks. Nothing here imports the
// commands themselves, so reading the flags costs next to nothing.

export type GlobalFlags = EditionFlags & {
  db?: string;
  userId?: string;
  /** Session-host mode: the Unix socket to listen on (`bubo --host <socket>`, started by the SSH server). */
  host?: string;
  positionals: string[];
};

// Consume only LEADING --db/--user-id global flags (either --name=value or
// --name value form) and the flags the edition defines (edition/context.ts);
// everything from the first other token onward is the subcommand and its
// args, passed through untouched.
export function splitGlobalFlags(argv: string[]): GlobalFlags {
  const result: GlobalFlags = { positionals: [] };
  let i = 0;
  while (i < argv.length && argv[i].startsWith("--")) {
    // "--" ends global flags; the SSH server always inserts it before the
    // client's own arguments so those can never be parsed as globals.
    if (argv[i] === "--") { i += 1; break; }
    const eq = argv[i].indexOf("=");
    const name = eq === -1 ? argv[i].slice(2) : argv[i].slice(2, eq);
    if (eq === -1 && name in EDITION_BOOLEAN_FLAGS) { (result as any)[EDITION_BOOLEAN_FLAGS[name]!] = true; i += 1; continue; }
    if (name !== "db" && name !== "user-id" && name !== "host" && !(name in EDITION_VALUE_FLAGS)) break;
    const value = eq === -1 ? argv[i + 1] : argv[i].slice(eq + 1);
    if (name === "db") result.db = value;
    else if (name === "host") result.host = value;
    else if (name in EDITION_VALUE_FLAGS) (result as any)[EDITION_VALUE_FLAGS[name]!] = value;
    else result.userId = value;
    i += eq === -1 ? 2 : 1;
  }
  result.positionals = argv.slice(i);
  return result;
}

// A CLI result that must be printed to stderr with exit status 1.
export const isDenied = (r: unknown): r is Denied => typeof r === "object" && r !== null && "denied" in r;

// Given the args after the "crosspoint" subcommand, return the file positional
// (the first non-flag token that isn't the value of --host), or undefined.
export function crosspointFileArg(args: string[]): string | undefined {
  const hostIdx = args.indexOf("--host");
  const filtered = hostIdx !== -1
    ? args.filter((_, i) => i !== hostIdx && i !== hostIdx + 1)
    : args;
  return filtered.find(a => !a.startsWith("--"));
}

