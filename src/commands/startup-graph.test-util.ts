import { existsSync, readFileSync } from "fs";
import { dirname, join, relative, resolve } from "path";

const STATIC = /^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm;
const DYNAMIC = /\bimport\s*\(\s*(["'`]?)([^"'`)]*)\1\s*\)/g;
const uncommented = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\\w])\/\/.*$/gm, "$1");

/**
 * Every module a file loads the moment it is imported: its static imports,
 * followed all the way down. `import type` and `await import()` are left out,
 * since neither loads anything at start. Paths are relative to `root`; a
 * package is listed by its name.
 */
export function loadedAtStart(root: string, entry: string): string[] {
  return walkImports(root, entry, false);
}

/**
 * Every module a file can ever load: its static imports and its literal
 * `import("…")`s, followed all the way down. This is what `bun build` bundles
 * into a compiled binary, so it is what that binary carries and parses at start
 * whether or not a dynamic import ever runs. An `import()` of anything but a
 * literal path is an error: the walk could not see where it leads.
 */
export function reachable(root: string, entry: string): string[] {
  return walkImports(root, entry, true);
}

function walkImports(root: string, entry: string, dynamic: boolean): string[] {
  const seen = new Set<string>();
  const walk = (file: string) => {
    const rel = relative(root, file);
    if (seen.has(rel)) return;
    seen.add(rel);
    const source = readFileSync(file, "utf8");
    const specs = [...source.matchAll(STATIC)].map(m => m[1]!);
    if (dynamic) {
      for (const m of uncommented(source).matchAll(DYNAMIC)) {
        if (m[1] === "" || m[1] === "`" && m[2]!.includes("${")) throw new Error(`${rel} has an import() of something other than a literal path (${m[0]}): this walk cannot follow it`);
        specs.push(m[2]!);
      }
    }
    for (const spec of specs) {
      if (!spec.startsWith(".")) { seen.add(spec); continue; }
      // "./x.js" names x.ts here; anything else that is not code (a .md, a .json) loads no modules.
      const base = resolve(dirname(file), spec.replace(/\.jsx?$/, ""));
      const hit = [base, `${base}.ts`, `${base}.tsx`, join(base, "index.ts")].find(p => existsSync(p) && /\.tsx?$/.test(p));
      if (hit) walk(hit);
      else if (!existsSync(resolve(dirname(file), spec))) throw new Error(`${rel} imports ${spec}, which this walk cannot find: a heavy module could hide behind it`);
    }
  };
  walk(resolve(root, entry));
  return [...seen].sort();
}

/** Lives under screens/ but is plain filtering logic with no imports of its own; the queries use it. */
const LIGHT = ["screens/post-filter.ts"];

/** The code behind the commands: what each one runs, and the dispatcher that runs it. A Tab press only reads the commands' words. */
export const RUNS_COMMANDS = (m: string) => m === "cli.ts" || /^commands\/(handlers\/|dispatch\.ts|runnable\.ts|core-handlers\.ts|parse\.ts|help\.ts|completions\.ts|scripts\/)/.test(m)
  || m === "agent/commands.ts" || /(^|\/)[\w-]*handlers\.ts$/.test(m);

/** What a Tab press must never wait for: the reader's screens, the commands' own machinery, the session-host server. */
export const HEAVY = (m: string) => !LIGHT.includes(m) && (m === "ink" || m === "react" || m === "cli.ts" || m === "app.tsx" || /^(screens|components|epub|host)\//.test(m) || m === "feeds/fetcher.ts");
