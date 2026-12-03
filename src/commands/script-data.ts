import { createHash } from "crypto";
import type { Command, Values } from "./registry";

// The command tree as the completion scripts carry it: plain lines the shell
// reads as data, never as code.

const values = (v: Values | undefined): string =>
  v === undefined ? "" : Array.isArray(v) ? v.join(",") : "@";

/** One line per command, flag and argument, tab-separated: path, kind, name, values, summary.
 *  path   = the parent commands joined by spaces ("" at the top; "completions" for its subcommand install)
 *  kind   = "c" command | "f" flag | "a" argument (in order)
 *         | "w" a flag that changes what the arguments are (registry.ts, argsWhenGiven): with it on
 *           the line, they are the "a" rows under the path "<path> <flag>" (none: no arguments)
 *  values = ""  (a command; a flag without a value; a free-text argument)
 *         | "=" (a flag that takes free text)
 *         | "@" (ask the server)
 *         | "a,b,c" (a fixed list)
 *  An argument has no summary; its last field is "repeat" when it repeats, as `complete()` reads it. */
export function scriptData(tree: Command[]): string {
  const lines: string[] = [];
  const walk = (commands: Command[], path: string[]) => {
    const at = path.join(" ");
    for (const c of commands) {
      lines.push([at, "c", c.name, "", c.summary].join("\t"));
      const here = [...path, c.name].join(" ");
      for (const f of c.flags ?? []) {
        const v = f.values ? values(f.values) : f.value !== undefined ? "=" : "";
        lines.push([here, "f", f.name, v, f.summary ?? ""].join("\t"));
      }
      for (const f of c.flags ?? []) {
        if (!f.argsWhenGiven) continue;
        lines.push([here, "w", f.name, "", ""].join("\t"));
        for (const a of f.argsWhenGiven) lines.push([`${here} ${f.name}`, "a", a.name, values(a.values), a.repeat ? "repeat" : ""].join("\t"));
      }
      for (const a of c.args ?? []) lines.push([here, "a", a.name, values(a.values), a.repeat ? "repeat" : ""].join("\t"));
      walk(c.subcommands ?? [], [...path, c.name]);
    }
  };
  walk(tree, []);
  return lines.join("\n");
}

/** A short, stable name for one key's command data: the first 12 hex characters of its SHA-256.
 *  `__complete --version` answers it for the key asking, and each script bakes the one for the data
 *  it carries, so "Bubo's commands have changed" is printed only when they have. */
export function commandDigest(data: string): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 12);
}
