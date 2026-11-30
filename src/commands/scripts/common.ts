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

/**
 * The options every lookup starts with: never prompt, give up on a dead
 * connection fast, and forward nothing. ssh uses the first value it is given
 * for an option, so these win over anything typed.
 */
export const LOOKUP_OPTIONS = "-o BatchMode=yes -o ConnectTimeout=2 -o ServerAliveInterval=1 -o ServerAliveCountMax=2 -o ClearAllForwardings=yes";

/**
 * Connection sharing, which each script adds after LOOKUP_OPTIONS (and before
 * the typed options, so it wins over them) from one small function used by
 * both the lookup and the digest check. The first lookup opens a connection
 * and it stays for a minute after the last one, so each Tab press after the
 * first skips the SSH handshake (about 0.2 s).
 *
 * The socket is $HOME/.ssh/bubo-<key>, <key> being the number POSIX cksum
 * prints for the host as typed followed by the copied options: a different
 * alias, port, identity or user (another account on the same server) gets its
 * own connection. ssh's %C would not do: it ignores the alias and the key.
 * The path is the expanded $HOME, with no ~ or % for ssh to expand.
 *
 * Nothing is added (the lookup simply connects each time) unless ~/.ssh is a
 * directory, cksum answers, and the path is at most SOCKET_MAX characters, all
 * from SOCKET_CHARS. ssh cannot create the socket otherwise and the lookup
 * would fail outright: it binds to the path plus a 17-character suffix, and a
 * socket's path may be 104 bytes on macOS (108 on Linux). The plain ASCII set
 * also keeps characters out that ssh's -o parsing or its ${VAR} and %
 * expansion would act on (blanks, quotes, backslashes, $, %), and makes
 * characters and bytes the same count.
 */
export const SHARE_MASTER = "-o ControlMaster=auto";
export const SHARE_PERSIST = "-o ControlPersist=60";
export const SOCKET_MAX = "80";
/** Every character a socket path may hold, spelled out (no ranges, which some shells read by locale). The - is last, so it is literal in a bracket expression. */
export const SOCKET_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/._+@-";

/**
 * For sh -c, when the system has neither timeout nor gtimeout: runs its
 * arguments ("$@", never text pasted in) and stops them after 3 seconds. The
 * answer goes through a temporary file, so neither the watchdog nor anything
 * the stopped command left running can hold the shell's pipe open.
 */
export const WATCHDOG = `f=$(mktemp) || exit 1; "$@" >"$f" & p=$!; (sleep 3; kill "$p" 2>/dev/null) >/dev/null 2>&1 & w=$!; wait "$p"; s=$?; kill "$w" 2>/dev/null; [ "$s" = 0 ] && cat "$f"; rm -f "$f"; exit "$s"`;
