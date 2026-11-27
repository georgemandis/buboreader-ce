import notesMd from "./release-notes.md" with { type: "text" };
import { remoteCommand } from "./edition/identity";

// Release notes live in one plain-text file (release-notes.md) that is bundled
// into the binary, so they are read locally with no network: Settings → What's
// new and the `whatsnew` command. Each edition has its own file.

export interface Release { version: string; date: string; lines: string[] }

export function parseReleaseNotes(md: string): Release[] {
  const out: Release[] = [];
  let current: Release | null = null;
  for (const raw of md.replace(/<!--[\s\S]*?-->/g, "").split("\n")) {
    const head = /^##\s+(\d+\.\d+\.\d+)\s+[—-]\s+(\d{4}-\d{2}-\d{2})\s*$/.exec(raw);
    if (head) { current = { version: head[1]!, date: head[2]!, lines: [] }; out.push(current); continue; }
    if (!current) continue;
    const item = /^-\s+(.*)$/.exec(raw);
    if (item) current.lines.push(item[1]!.trim());
    else if (raw.trim() && current.lines.length) current.lines[current.lines.length - 1] += ` ${raw.trim()}`;   // a wrapped line
  }
  return out;
}

let parsed: Release[] | null = null;
export const releaseNotes = (): Release[] => (parsed ??= parseReleaseNotes(notesMd));

/** The page shown in Settings → What's new. */
export function notesMarkdown(): string {
  return releaseNotes().map(r => `## ${r.version}  ·  ${r.date}\n\n${r.lines.map(l => `- ${l}`).join("\n")}`).join("\n\n") + "\n";
}

/** Plain text for the command line: the newest `limit` releases. */
export function notesText(limit = 5): string {
  const all = releaseNotes();
  const shown = all.slice(0, limit);
  const body = shown.map(r => `${r.version}  ${r.date}\n${r.lines.map(l => `  - ${l}`).join("\n")}`).join("\n\n");
  return all.length > shown.length ? `${body}\n\nOlder releases: ${remoteCommand("whatsnew --all")}` : body;
}

/** One release's lines as markdown bullets (what a GitHub release says), or null when there is no such release. */
export function sectionFor(version: string): string | null {
  const r = releaseNotes().find(x => x.version === version);
  return r ? r.lines.map(l => `- ${l}`).join("\n") : null;
}
