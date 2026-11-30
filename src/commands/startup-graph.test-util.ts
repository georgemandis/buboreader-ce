import { existsSync, readFileSync } from "fs";
import { dirname, join, relative, resolve } from "path";

const STATIC = /^\s*(?:import|export)\s+(?!type\b)(?:[^"';]*?\sfrom\s+)?["']([^"']+)["']/gm;

/**
 * Every module a file loads the moment it is imported: its static imports,
 * followed all the way down. `import type` and `await import()` are left out,
 * since neither loads anything at start. Paths are relative to `root`; a
 * package is listed by its name.
 */
export function loadedAtStart(root: string, entry: string): string[] {
  const seen = new Set<string>();
  const walk = (file: string) => {
    const rel = relative(root, file);
    if (seen.has(rel)) return;
    seen.add(rel);
    for (const m of readFileSync(file, "utf8").matchAll(STATIC)) {
      const spec = m[1]!;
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

/** What a Tab press must never wait for: the reader's screens, the commands' own machinery, the session-host server. */
export const HEAVY = (m: string) => !LIGHT.includes(m) && (m === "ink" || m === "react" || m === "cli.ts" || m === "app.tsx" || /^(screens|components|epub|host)\//.test(m) || m === "feeds/fetcher.ts");
