import type { Connect } from "../connect";

// What the three script generators share.

/** `data` is scriptData() for one key; each script bakes commandDigest(data) for the staleness hint. */
export interface ScriptInput { data: string; connect: Connect; installLine: string }

/**
 * A script written out as it will be printed. Backslashes are kept as typed;
 * `\${` stands for the shell's own `${` (so it is not a substitution here);
 * each `${…}` is a substitution point, and every value put there is already
 * quoted for the shell it lands in.
 */
export function template(strings: TemplateStringsArray, ...values: string[]): string {
  return strings.raw.map((s, i) => s.replaceAll("\\${", "${") + (values[i] ?? "")).join("");
}

/** A word for sh, bash or zsh, single-quoted: nothing inside is expanded. */
export const shQuote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/** A word for fish, single-quoted: only \\ and \' mean anything inside. */
export const fishQuote = (s: string) => `'${s.replace(/[\\']/g, "\\$&")}'`;

/** The cache files under ${XDG_CACHE_HOME:-$HOME/.cache}/bubo/ for this server: the command digest it last reported, and the day it was last asked. */
export function cacheFiles(connect: Connect): { digest: string; checked: string } {
  const key = (connect.hosts[0] ?? "").replace(/[^A-Za-z0-9.-]/g, "_") || "host";
  return { digest: `commands-${key}`, checked: `checked-${key}` };
}

/** The heredoc marker for the data block. Every data line holds tabs, so no line can equal it. */
export const DATA_END = "BUBO_DATA_END";

/** The options every lookup starts with: never prompt, give up on a dead connection fast, forward nothing. */
export const LOOKUP_OPTIONS = "-o BatchMode=yes -o ConnectTimeout=2 -o ServerAliveInterval=1 -o ServerAliveCountMax=2 -o ClearAllForwardings=yes";

/**
 * For sh -c, when the system has neither timeout nor gtimeout: runs its
 * arguments ("$@", never text pasted in) and stops them after 3 seconds. The
 * answer goes through a temporary file, so neither the watchdog nor anything
 * the stopped command left running can hold the shell's pipe open.
 */
export const WATCHDOG = `f=$(mktemp) || exit 1; "$@" >"$f" & p=$!; (sleep 3; kill "$p" 2>/dev/null) >/dev/null 2>&1 & w=$!; wait "$p"; s=$?; kill "$w" 2>/dev/null; [ "$s" = 0 ] && cat "$f"; rm -f "$f"; exit "$s"`;
