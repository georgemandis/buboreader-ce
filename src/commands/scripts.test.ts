import { test, expect, beforeEach, afterAll } from "bun:test";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, chmodSync, realpathSync, symlinkSync, lstatSync } from "fs";
import { tmpdir } from "os";
import { join } from "path";
import { LOCAL_CONTEXT } from "../edition/context";
import { cmdCompletions } from "./completions";
import { scriptData, commandDigest } from "./script-data";
import { commandTree, type Command } from "./registry";
import { bashScript } from "./scripts/bash";
import { fishScript } from "./scripts/fish";
import { zshScript } from "./scripts/zsh";
import { installScript } from "./scripts/install";

// Each generated script, run in the real shell against a fake `ssh` first on
// PATH. A shell that is not installed skips its tests.

const CONNECT = "ssh -p 2222 bubo.example.com";
const dir = realpathSync(mkdtempSync(join(tmpdir(), "bubo-completions-")));
const bin = join(dir, "bin"), cache = join(dir, "cache"), home = join(dir, "home"), log = join(dir, "ssh.log");
mkdirSync(bin); mkdirSync(home);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// The fake ssh: logs its arguments one per line (then "--end--"), answers
// `__complete '--version'` with a command digest (another key's) and anything else with two feeds, the
// second titled with shell syntax. FAKE_SSH_FAIL=1 makes it fail; FAKE_SSH_ONE=1 answers one feed;
// FAKE_SSH_QUERY=1 answers an address with ?…= in it; FAKE_SSH_TWO_QUERIES=1 answers two that share
// a prefix through the ?…=; FAKE_SSH_JULIA=1 answers one feed whose title is not in its address; FAKE_SSH_SLEEP=n stalls first.
writeFileSync(join(bin, "ssh"), `#!/bin/sh
for a in "$@"; do printf '%s\\n' "$a" >> "$FAKE_SSH_LOG"; done
printf -- '--end--\\n' >> "$FAKE_SSH_LOG"
[ "$FAKE_SSH_FAIL" = 1 ] && exit 255
[ -n "$FAKE_SSH_SLEEP" ] && sleep "$FAKE_SSH_SLEEP"
if [ "$FAKE_SSH_QUERY" = 1 ]; then printf 'https://ex.com/feed?format=rss\tQuery\n'; exit 0; fi
if [ "$FAKE_SSH_JULIA" = 1 ]; then printf 'https://jvns.ca/atom.xml\tJulia Evans\n'; exit 0; fi
if [ "$FAKE_SSH_TWO_QUERIES" = 1 ]; then printf 'https://www.youtube.com/feeds/videos.xml?channel_id=UCa1\tA\nhttps://www.youtube.com/feeds/videos.xml?channel_id=UCb2\tB\n'; exit 0; fi
for a in "$@"; do last=$a; done
if [ "$last" = "'--version'" ]; then printf 'abcdef012345\\n'; exit 0; fi
printf 'https://a.example/feed\\tA Feed\\n'
[ "$FAKE_SSH_ONE" = 1 ] || printf 'https://b.example/feed\\tB $(touch PWNED) \`touch PWNED\`\\n'
`);
chmodSync(join(bin, "ssh"), 0o755);

/** What every lookup starts with, before the options it copies from the typed line. */
const LOOKUP = "-o BatchMode=yes -o ConnectTimeout=2 -o ServerAliveInterval=1 -o ServerAliveCountMax=2 -o ClearAllForwardings=yes";

// A PATH with no timeout or gtimeout on it: the fake ssh, then just the tools the scripts use.
const bare = join(dir, "bare");
mkdirSync(bare);
for (const tool of ["sh", "sleep", "date", "mkdir", "mv", "cat", "rm", "mktemp"]) { const at = Bun.which(tool); if (at) symlinkSync(at, join(bare, tool)); }
const NO_TIMEOUT = { PATH: `${bin}:${bare}` };

const today = new TextDecoder().decode(Bun.spawnSync(["date", "+%Y-%m-%d"]).stdout).trim();
// TERM is set because an interactive fish 3 warns on stderr without one (CI has none).
const env = (extra: Record<string, string> = {}) => ({ PATH: `${bin}:${process.env.PATH}`, HOME: home, XDG_CACHE_HOME: cache, FAKE_SSH_LOG: log, LC_ALL: "C", TERM: "dumb", ...extra });
/** The ssh calls the fake has seen, each as its arguments joined by spaces. */
const calls = () => existsSync(log) ? readFileSync(log, "utf8").split("--end--\n").filter(Boolean).map(c => c.trimEnd().split("\n").join(" ")) : [];

// Homes for connection sharing. The default home above has no .ssh, so the other tests' lookups share
// nothing. These sit under /tmp, not tmpdir(): macOS's is long enough on its own to make a socket path too long.
const homes = realpathSync(mkdtempSync("/tmp/bubo-h-"));
afterAll(() => rmSync(homes, { recursive: true, force: true }));
const withSsh = (h: string) => { mkdirSync(join(h, ".ssh"), { recursive: true }); return h; };
const SSH_HOME = withSsh(join(homes, "h"));
const LONG_HOME = withSsh(join(homes, "x".repeat(80 - "/.ssh/bubo-".length - join(homes, "").length)));
const SPACED_HOME = withSsh(join(homes, "a b"));
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A call that shares the connection for HOME `h`: the sharing options between the fixed ones and the copied ones. */
const sharing = (h: string) => new RegExp(`^${escapeRe(LOOKUP)} -o ControlMaster=auto -o ControlPath=${escapeRe(h)}/\\.ssh/bubo-\\d+ -o ControlPersist=60 -`);
const controlPath = (call: string) => /ControlPath=(\S+)/.exec(call)?.[1];

beforeEach(() => {
  rmSync(log, { force: true });
  rmSync(join(dir, "PWNED"), { force: true });
  rmSync(cache, { recursive: true, force: true });
  // Today's version check has happened, so no background call muddies the log.
  mkdirSync(join(cache, "bubo"), { recursive: true });
  writeFileSync(join(cache, "bubo", "checked-bubo.example.com"), today + "\n");
});

function scriptFile(shell: string, text?: string): string {
  const path = join(dir, `bubo.${shell}`);
  writeFileSync(path, text ?? (cmdCompletions(LOCAL_CONTEXT, { shell, aliases: ["reader"] }, CONNECT) as string));
  return path;
}

function run(cmd: string[], extra: Record<string, string> = {}) {
  const p = Bun.spawnSync(cmd, { cwd: dir, env: env(extra), stdout: "pipe", stderr: "pipe" });
  return { out: p.stdout.toString(), err: p.stderr.toString(), code: p.exitCode };
}

/** Data with a summary written to break out of a quote, in each shell's syntax. */
const HOSTILE = scriptData([{ name: "evil", summary: "$(touch PWNED) `touch PWNED` (touch PWNED) ' \" \\ ; touch PWNED BUBO_DATA_END", flags: [{ name: "--x", summary: "'$(touch PWNED)'" }] }]);
const HOSTILE_INPUT = { data: HOSTILE, connect: { hosts: ["bubo.example.com"], port: "2222" }, installLine: "x" };
/** The digest the scripts for LOCAL_CONTEXT bake in, which `__complete --version` answers for that key. */
const OWN_DIGEST = commandDigest(scriptData(commandTree(LOCAL_CONTEXT)));

const which = (name: string) => Bun.which(name) ?? undefined;
const SHELL_BIN: Record<string, string | undefined> = { bash: which("bash"), zsh: which("zsh"), fish: which("fish") };

for (const [shell, check] of [["bash", ["-n"]], ["zsh", ["-n"]], ["fish", ["--no-execute"]]] as const) {
  test.skipIf(!SHELL_BIN[shell])(`${shell}: the script parses`, () => {
    const r = run([SHELL_BIN[shell]!, ...check, scriptFile(shell)]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
  });
}

// A real interactive shell in a pseudo-terminal (zsh's zpty module): the
// setup line runs first, then each argument is typed on a fresh line, and
// what the terminal showed is printed after it.
const PTY = `zmodload zsh/zpty zsh/zselect zsh/datetime
setup=$1; shift
zpty z env -i HOME=$HOME PATH=$PATH TERM=dumb FAKE_SSH_LOG=$FAKE_SSH_LOG FAKE_SSH_ONE=$FAKE_SSH_ONE FAKE_SSH_QUERY=$FAKE_SSH_QUERY FAKE_SSH_TWO_QUERIES=$FAKE_SSH_TWO_QUERIES XDG_CACHE_HOME=$XDG_CACHE_HOME \${=PTY_SHELL}
drain() {
  local chunk; local -F quiet=$(( EPOCHREALTIME + 0.4 )) stop=$(( EPOCHREALTIME + 5 ))
  out=''
  while (( EPOCHREALTIME < quiet && EPOCHREALTIME < stop )); do
    if zpty -r -t z chunk; then out+=$chunk; quiet=$(( EPOCHREALTIME + 0.4 )); else zselect -t 2; fi
  done
}
drain
zpty -w z "$setup"
drain
for keys in "$@"; do
  zpty -w -n z "$keys"
  drain
  print -r -- "=== \${keys//$'\\t'/<TAB>}"; print -r -- "\${out//$'\\r'/}"
  zpty -w -n z $'\\C-u'
  drain
done
zpty -d z
`;
writeFileSync(join(dir, "pty.zsh"), PTY);

function ptySession(shell: string, setup: string, keys: string[], extra: Record<string, string> = {}): string[] {
  const r = run([SHELL_BIN.zsh!, "-f", join(dir, "pty.zsh"), setup, ...keys], { PTY_SHELL: shell, ...extra });
  const backspaced = (s: string) => { let t = s; while (/[^\x08\n]\x08/.test(t)) t = t.replace(/[^\x08\n]\x08/g, ""); return t; };
  return r.out.split(/^=== .*$/m).slice(1).map(s => backspaced(s.replace(/\x07|\x1b\[[0-9;?]*[A-Za-z]/g, "")));
}

// ── bash ────────────────────────────────────────────────────────────────
// Both the macOS system bash (3.2) and the first bash on PATH, when they differ.

const BASHES = [...new Set(["/bin/bash", SHELL_BIN.bash].filter((b): b is string => !!b && existsSync(b)).map(b => realpathSync(b)))];

// Source the script, set COMP_* as bash would for the line, call the function
// registered for ssh, print COMPREPLY one per line. The call's own output goes to files.
const BASH_DRIVER = `source "$1"; shift
COMP_LINE=$1; COMP_POINT=\${#1}; shift
COMP_WORDS=("$@"); COMP_CWORD=$(( $# - 1 ))
fn=$(complete -p ssh); fn=\${fn#*-F }; fn=\${fn%% *}
"$fn" ssh "\${COMP_WORDS[COMP_CWORD]}" "\${COMP_WORDS[COMP_CWORD-1]}" >"$CALL_OUT" 2>"$CALL_ERR"
for r in "\${COMPREPLY[@]}"; do printf '%s\\n' "$r"; done
`;
writeFileSync(join(dir, "driver.bash"), BASH_DRIVER);

function bashComplete(bash: string, line: string, extra: Record<string, string> = {}, script = scriptFile("bash")) {
  const words = line.split(" ");
  const r = run([bash, "--norc", "--noprofile", join(dir, "driver.bash"), script, line, ...words], { CALL_OUT: join(dir, "call.out"), CALL_ERR: join(dir, "call.err"), ...extra });
  return { replies: r.out === "" ? [] : r.out.trimEnd().split("\n"), err: r.err, callOut: readFileSync(join(dir, "call.out"), "utf8"), callErr: readFileSync(join(dir, "call.err"), "utf8") };
}

for (const bash of BASHES) {
  const v = new TextDecoder().decode(Bun.spawnSync([bash, "-c", "echo $BASH_VERSION"]).stdout).trim();
  const t = (name: string, fn: () => void, timeout?: number) => test(`bash ${v}: ${name}`, fn, timeout);

  t("command names after the host", () => {
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com po").replies).toEqual(["posts"]);
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com ").replies).toContain("completions");
  });
  test.skipIf(!SHELL_BIN.zsh)(`bash ${v}: in a real terminal, Tab finishes the word, and Enter runs what it made`, () => {
    // The fake ssh logs the finished line when Enter runs it; the lookups are logged too, and dropped here.
    ptySession(`${bash} --norc --noprofile -i`, `PS1='$ '; source ${scriptFile("bash")}`, [
      "ssh -p 2222 bubo.example.com po\t\n",
      "ssh -p 2222 bubo.example.com posts --fe\t\n",
      "ssh -p 2222 bubo.example.com posts --feed https://b\t\n",
      "ssh -p 2222 bubo.example.com posts --feed https:\t\n",
      "ssh reader read 'https://b\t\n",
      "ssh -p 2222 bubo.example.com completions f\t\n",
    ]);
    ptySession(`${bash} --norc --noprofile -i`, `PS1='$ '; source ${scriptFile("bash")}`, [
      "ssh -p 2222 bubo.example.com read https://ex.com/feed?format=r\t\n",
    ], { FAKE_SSH_QUERY: "1" });
    expect(calls().filter(c => !c.includes("__complete"))).toEqual([
      "-p 2222 bubo.example.com posts",
      "-p 2222 bubo.example.com posts --feed",
      "-p 2222 bubo.example.com posts --feed https://b.example/feed",
      "-p 2222 bubo.example.com posts --feed https://",
      "reader read https://b.example/feed",
      "-p 2222 bubo.example.com completions fish",
      "-p 2222 bubo.example.com read https://ex.com/feed?format=rss",
    ]);
  }, 30_000);
  test.skipIf(!SHELL_BIN.zsh)(`bash ${v}: a second Tab on an address with ?…= in it finishes the address, not a second copy of it`, () => {
    // The first Tab inserts the shared prefix, escaped (videos.xml\\?channel_id=UC); readline
    // then breaks the word at its unescaped "=", so the second Tab replaces only what follows it.
    ptySession(`${bash} --norc --noprofile -i`, `PS1='$ '; source ${scriptFile("bash")}`, [
      "ssh -p 2222 bubo.example.com posts --feed https://www.y\ta\t\n",
    ], { FAKE_SSH_TWO_QUERIES: "1" });
    expect(calls().filter(c => !c.includes("__complete"))).toEqual([
      "-p 2222 bubo.example.com posts --feed https://www.youtube.com/feeds/videos.xml?channel_id=UCa1",
    ]);
  }, 30_000);
  t("flags of a command", () => {
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com posts --f").replies).toEqual(["--feed"]);
  });
  t("a fixed list", () => {
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com completions ").replies).toEqual(["install", "zsh", "fish", "bash"]);
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com completions install ").replies).toEqual(["zsh", "fish", "bash"]);
  });
  t("a live value asks the server, with the typed options", () => {
    const r = bashComplete(bash, "ssh -i k -p 2222 me@bubo.example.com posts --feed ");
    expect(r.replies).toEqual(["https://a.example/feed", "https://b.example/feed"]);
    expect(calls()).toEqual([`${LOOKUP} -i k -p 2222 me@bubo.example.com __complete 'posts' '--feed' '='`]);
  });
  t("the partial travels with its =, and a quote in a word is escaped for the server", () => {
    bashComplete(bash, "ssh -p2222 bubo.example.com mark it\\'s htt");
    expect(calls()).toEqual([`${LOOKUP} -p 2222 bubo.example.com __complete 'mark' 'it'\\''s' '=htt'`]);
  });
  t("only values that start with the typed word, from its last : on, since that is the part bash replaces", () => {
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com read https://b").replies).toEqual(["//b.example/feed"]);
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com read 'https://b").replies).toEqual(["https://b.example/feed"]);
  });
  t("an alias needs no port", () => {
    expect(bashComplete(bash, "ssh reader po").replies).toEqual(["posts"]);
  });
  t("nothing in a candidate is executed", () => {
    bashComplete(bash, "ssh -p 2222 bubo.example.com posts --feed ");
    expect(existsSync(join(dir, "PWNED"))).toBe(false);
  });
  t("another host is left alone", () => {
    const r = bashComplete(bash, "ssh other.example.com ");
    expect(calls()).toEqual([]);
    expect(r.replies).not.toContain("posts");
  });
  t("the right host on the wrong port is left alone", () => {
    expect(bashComplete(bash, "ssh bubo.example.com ").replies).toEqual([]);
    expect(bashComplete(bash, "ssh -p 22 bubo.example.com ").replies).toEqual([]);
    expect(calls()).toEqual([]);
  });
  t("the cursor still on the host is left alone", () => {
    expect(bashComplete(bash, "ssh -p 2222 bubo.example").replies).toEqual([]);
  });
  t("a failed lookup offers nothing and prints nothing", () => {
    const r = bashComplete(bash, "ssh -p 2222 bubo.example.com posts --feed ", { FAKE_SSH_FAIL: "1" });
    expect(r.replies).toEqual([]);
    expect(r.callOut).toBe("");
    expect(r.callErr).toBe("");
    expect(r.err).toBe("");
  });
  t("an earlier ssh completion keeps every other host", () => {
    const script = join(dir, "with-fallback.bash");
    writeFileSync(script, `_fake_ssh() { COMPREPLY=(from-the-old-one); }\ncomplete -o nospace -F _fake_ssh ssh\nsource ${scriptFile("bash")}\nsource ${scriptFile("bash")}\n`);
    expect(bashComplete(bash, "ssh other.example.com ", {}, script).replies).toEqual(["from-the-old-one"]);
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com po", {}, script).replies).toEqual(["posts"]);
    const spec = run([bash, "--norc", "--noprofile", "-c", `source ${script}; complete -p ssh`]).out.trim();
    expect(spec).toBe("complete -o nospace -F _bubo_ssh ssh");
  });
  t("an earlier completion made of actions, not a function, still answers other hosts", () => {
    const script = join(dir, "with-actions.bash");
    writeFileSync(script, `complete -A hostname -W 'alpha beta' ssh\nsource ${scriptFile("bash")}\n`);
    expect(bashComplete(bash, "ssh al", {}, script).replies).toEqual(["alpha"]);
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com po", {}, script).replies).toEqual(["posts"]);
  });
  t("bash-completion sourced after this file: its loader is asked on the first other-host Tab", () => {
    const script = join(dir, "loader-after.bash");
    writeFileSync(script, [
      `source ${scriptFile("bash")}`,
      `_stub_ssh() { COMPREPLY=(from-the-loader); }`,
      `_completion_loader() { [ "$1" = ssh ] && complete -F _stub_ssh ssh; return 124; }`,
      "",
    ].join("\n"));
    // One shell, two Tab presses: another host (the loader runs), then Bubo again.
    const twice = join(dir, "twice.bash");
    writeFileSync(twice, `source "$1"
tab() { COMP_LINE=$1; COMP_POINT=\${#1}; shift; COMP_WORDS=("$@"); COMP_CWORD=$(( $# - 1 )); COMPREPLY=(); _bubo_ssh ssh "\${COMP_WORDS[COMP_CWORD]}" ssh; printf '%s\\n' "\${COMPREPLY[@]}"; }
tab "ssh other " ssh other ""
complete -p ssh
tab "ssh -p 2222 bubo.example.com po" ssh -p 2222 bubo.example.com po
`);
    const r = run([bash, "--norc", "--noprofile", twice, script]);
    expect(r.err).toBe("");
    expect(r.out.trimEnd().split("\n")).toEqual(["from-the-loader", "complete -F _bubo_ssh ssh", "posts"]);
    expect(bashComplete(bash, "ssh other ", {}, script).replies).toEqual(["from-the-loader"]);
  });
  t("only the options a lookup can use are copied into it", () => {
    bashComplete(bash, "ssh -N -L 1:2:3 -f -i k -4p 2222 bubo.example.com posts --feed ");
    expect(calls()).toEqual([`${LOOKUP} -i k -4 -p 2222 bubo.example.com __complete 'posts' '--feed' '='`]);
  });
  t("a lookup that hangs is stopped at 3 seconds, with no timeout command", () => {
    const start = Date.now();
    const r = bashComplete(bash, "ssh -p 2222 bubo.example.com posts --feed ", { ...NO_TIMEOUT, FAKE_SSH_SLEEP: "30" });
    expect(Date.now() - start).toBeLessThan(4500);
    expect(r.replies).toEqual([]);
    expect(r.callErr).toBe("");
  }, 10_000);
  t("a quick answer is not held up by the watchdog", () => {
    const start = Date.now();
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com posts --feed ", NO_TIMEOUT).replies).toHaveLength(2);
    expect(Date.now() - start).toBeLessThan(1500);
  });
  t("sourcing data full of shell syntax runs none of it", () => {
    const script = join(dir, "hostile.bash");
    writeFileSync(script, bashScript(HOSTILE_INPUT));
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com ", {}, script).replies).toEqual(["evil"]);
    expect(bashComplete(bash, "ssh -p 2222 bubo.example.com evil -", {}, script).replies).toEqual(["--x"]);
    expect(existsSync(join(dir, "PWNED"))).toBe(false);
  });
  t("version hint: asked once a day in the background, shown when sourced", () => {
    rmSync(join(cache, "bubo", "checked-bubo.example.com"));
    bashComplete(bash, "ssh -p 2222 bubo.example.com posts --feed ");
    const file = join(cache, "bubo", "commands-bubo.example.com");
    for (let i = 0; i < 50 && !existsSync(file); i++) Bun.sleepSync(50);
    expect(readFileSync(file, "utf8")).toBe("abcdef012345\n");
    expect(calls().filter(c => c.endsWith("__complete '--version'"))).toHaveLength(1);
    bashComplete(bash, "ssh -p 2222 bubo.example.com posts --feed ");
    Bun.sleepSync(200);
    expect(calls().filter(c => c.endsWith("__complete '--version'"))).toHaveLength(1);
    const shown = run([bash, "--norc", "--noprofile", "-i", "-c", `source ${scriptFile("bash")}`]);
    expect(shown.err).toContain("Bubo's commands have changed. Refresh completions: ssh -p 2222 bubo.example.com completions install bash --as reader | sh\n");
    expect(run([bash, "--norc", "--noprofile", "-c", `source ${scriptFile("bash")}`]).err).toBe("");
    // The server answering this key's own digest means nothing changed: no hint.
    writeFileSync(file, OWN_DIGEST + "\n");
    expect(run([bash, "--norc", "--noprofile", "-i", "-c", `source ${scriptFile("bash")}`]).err).not.toContain("Bubo's commands");
  });
}

// ── bash with the bash-completion package ──────────────────────────────
// Its own _ssh is loaded on first use (complete -D, _completion_loader or _comp_load), so
// this file's fallback has to reach it for every other host, whichever was sourced first.

const BASH_COMPLETION = ["/usr/share/bash-completion/bash_completion", "/opt/homebrew/share/bash-completion/bash_completion"].find(f => existsSync(f));
const BC_HOME = withSsh(join(homes, "bc"));
writeFileSync(join(BC_HOME, ".ssh", "config"), "Host alpha-host\n  HostName 127.0.0.1\n");

for (const bash of BASHES) {
  const v = new TextDecoder().decode(Bun.spawnSync([bash, "-c", "echo $BASH_VERSION"]).stdout).trim();
  for (const order of ["bash-completion first", "this file first"] as const) {
    test.skipIf(!BASH_COMPLETION || !SHELL_BIN.zsh || v.startsWith("3."))(`bash ${v} with bash-completion, ${order}: Bubo's commands after the Bubo host, bash-completion's own ssh completion everywhere else`, () => {
      const both = order === "bash-completion first" ? `source ${BASH_COMPLETION}; source ${scriptFile("bash")}` : `source ${scriptFile("bash")}; source ${BASH_COMPLETION}`;
      // Enter runs each finished line, and the fake ssh logs it.
      ptySession(`${bash} --norc --noprofile -i`, `PS1='$ '; ${both}`, [
        "ssh alp\t\n",                              // a host from ~/.ssh/config: only bash-completion knows it
        "ssh -p 2222 bubo.example.com po\t\n",
        "ssh -o BatchM\tyes\n",                     // an ssh option, from bash-completion's list
        "ssh alp\t\n",                              // a second time, from the spec the first one kept
        "ssh -p 2222 bubo.example.com completions f\t\n",
      ], { HOME: BC_HOME });
      // bash-completion's _ssh asks ssh itself for its option names (ssh -Q …): proof it ran, and dropped here.
      expect(calls().filter(c => !c.includes("__complete") && !c.startsWith("-Q "))).toEqual([
        "alpha-host",
        "-p 2222 bubo.example.com posts",
        "-o BatchMode=yes",
        "alpha-host",
        "-p 2222 bubo.example.com completions fish",
      ]);
    }, 30_000);
  }
}

// ── fish ────────────────────────────────────────────────────────────────

// fish with no configuration but its own completions, as a reader's conf.d sees it. A fish that carries
// them inside itself (4, as Homebrew builds it) has them anyway; one that reads them from its data folder
// (3, and 4 as Debian builds it) loses that folder from the search path with --no-config.
const FISH_OWN = "not set -q fish_complete_path[1]; and test -d $__fish_data_dir/completions; and set fish_complete_path $__fish_data_dir/completions";
// Interactive (-i), as a terminal's fish is: only there do fish's own ssh completions step aside after a Bubo host.
function fishComplete(line: string, extra: Record<string, string> = {}, script = scriptFile("fish")) {
  const r = run([SHELL_BIN.fish!, "--no-config", "-i", "-c", `${FISH_OWN}; source $argv[1]; complete -C $argv[2]`, script, line], extra);
  return { lines: r.out === "" ? [] : r.out.trimEnd().split("\n"), err: r.err };
}
const fishTest = (name: string, fn: () => void, timeout?: number) => test.skipIf(!SHELL_BIN.fish)(`fish: ${name}`, fn, timeout);
/** From fish 3.6 fish's own ssh suggestions step aside after a Bubo host; before it they follow Bubo's. */
const fishStepsAside = () => run([SHELL_BIN.fish!, "--no-config", "-c", "source $argv[1]; __bubo_fish_steps_aside; and echo yes", scriptFile("fish")]).out.trim() === "yes";
/** Bubo's candidates for the line: all of them from fish 3.6; before it, with fish's own (what fish gives without the file) taken out. */
function fishBubo(line: string, extra: Record<string, string> = {}) {
  const got = fishComplete(line, extra).lines;
  if (fishStepsAside()) return got;
  const none = join(dir, "none.fish");
  writeFileSync(none, "");
  const own = new Set(fishComplete(line, {}, none).lines);
  return got.filter(l => !own.has(l));
}

fishTest("command names, flags, a fixed list", () => {
  expect(fishComplete("ssh -p 2222 bubo.example.com po").lines).toContain("posts\tlist posts");
  expect(fishBubo("ssh -p 2222 bubo.example.com posts --f")).toEqual(["--feed\tone feed"]);
  expect(fishBubo("ssh -p 2222 bubo.example.com completions ")).toEqual(["install\tan installer: pipe it to sh", "zsh", "fish", "bash"]);
  expect(fishBubo("ssh -p 2222 bubo.example.com completions install ")).toEqual(["zsh", "fish", "bash"]);
});
fishTest("a live value asks the server, with the typed options", () => {
  expect(fishBubo("ssh -i k -p 2222 me@bubo.example.com posts --feed ")).toEqual(["https://a.example/feed\tA Feed", "https://b.example/feed\tB $(touch PWNED) `touch PWNED`"]);
  expect(calls()).toEqual([`${LOOKUP} -i k -p 2222 me@bubo.example.com __complete 'posts' '--feed' '='`]);
});
fishTest("a title fragment finds the address", () => {
  // fish matches what it is given against the typed word, descriptions included,
  // so the feed titled "Julia Evans" is offered by its address for "julia", which only the title holds.
  expect(fishComplete("ssh -p 2222 bubo.example.com posts --feed julia", { FAKE_SSH_JULIA: "1" }).lines).toContain("https://jvns.ca/atom.xml\tJulia Evans");
  expect(calls()).toEqual([`${LOOKUP} -p 2222 bubo.example.com __complete 'posts' '--feed' '=julia'`]);
});
fishTest("nothing in a candidate is executed", () => {
  fishComplete("ssh -p 2222 bubo.example.com posts --feed ");
  const script = join(dir, "hostile.fish");
  writeFileSync(script, fishScript(HOSTILE_INPUT));
  expect(fishComplete("ssh -p 2222 bubo.example.com ev", {}, script).lines).toContain("evil\t$(touch PWNED) `touch PWNED` (touch PWNED) ' \" \\ ; touch PWNED BUBO_DATA_END");
  expect(existsSync(join(dir, "PWNED"))).toBe(false);
});
fishTest("another host, or the wrong port, gets no Bubo commands and no lookup", () => {
  expect(fishComplete("ssh other.example.com po").lines).not.toContain("posts\tlist posts");
  expect(fishComplete("ssh bubo.example.com po").lines).not.toContain("posts\tlist posts");
  expect(fishComplete("ssh -p 2222 bubo.example.com posts --feed ", { FAKE_SSH_FAIL: "1" }).err).toBe("");
  expect(fishComplete("ssh other.example.com posts --feed ").lines.join("\n")).not.toContain("a.example");
  expect(calls().length).toBe(1);   // only the failed lookup above
});
fishTest("only the options a lookup can use are copied into it", () => {
  fishComplete("ssh -N -L 1:2:3 -i k -p 2222 bubo.example.com posts --feed ");
  expect(calls()).toEqual([`${LOOKUP} -i k -p 2222 bubo.example.com __complete 'posts' '--feed' '='`]);
});
fishTest("a lookup that hangs is stopped at 3 seconds, with no timeout command; a quick one is not held up", () => {
  let start = Date.now();
  expect(fishComplete("ssh -p 2222 bubo.example.com posts --feed ", { ...NO_TIMEOUT, FAKE_SSH_SLEEP: "30" }).lines.join("\n")).not.toContain("a.example");
  expect(Date.now() - start).toBeLessThan(4500);
  start = Date.now();
  expect(fishComplete("ssh -p 2222 bubo.example.com posts --feed ", NO_TIMEOUT).lines).toContain("https://a.example/feed\tA Feed");
  expect(Date.now() - start).toBeLessThan(1500);
}, 10_000);
fishTest("another host still gets fish's own ssh completion", () => {
  expect(fishComplete("ssh -").lines.some(l => l.startsWith("-p\t"))).toBe(true);
});
fishTest("after a Bubo host only Bubo's candidates (from fish 3.6; before it, among fish's own); everywhere else exactly what fish offers without this file, sourced once or twice", () => {
  const only = fishStepsAside();
  const none = join(dir, "none.fish"), twice = join(dir, "twice.fish");
  writeFileSync(none, "");
  writeFileSync(twice, `source ${scriptFile("fish")}\nsource ${scriptFile("fish")}\n`);
  for (const script of [scriptFile("fish"), twice]) {
    for (const line of ["ssh ", "ssh -", "ssh -o Batch", "ssh -l ", "ssh -p 2222 bubo.exa", "ssh other.example.com ", "ssh -p 22 bubo.example.com ", "ssh bubo.example.com ls ", "scp "]) {
      // Names only: fish itself sometimes describes a builtin as "Command to run" and sometimes by what it does.
      const names = (s: string) => fishComplete(line, {}, s).lines.map(l => l.split("\t")[0]);
      expect(names(script), line).toEqual(names(none));
    }
    const first = (line: string, want: string[]) => { const got = fishComplete(line, {}, script); expect(got.err).toBe(""); if (only) expect(got.lines).toEqual(want); else for (const w of want) expect(got.lines).toContain(w); };
    first("ssh -p 2222 bubo.example.com po", ["posts\tlist posts"]);
    if (only) first("ssh -p 2222 bubo.example.com -", []);
    first("ssh reader completions ", ["install\tan installer: pipe it to sh", "zsh", "fish", "bash"]);
  }
  // The line with the commands is fish's own, so this is a real check, not two empty lists.
  expect(fishComplete("ssh other.example.com l", {}, none).lines.some(l => l.endsWith("\tCommand to run"))).toBe(true);
});
fishTest("fish's own ssh completions are rewritten only from fish 3.6, whatever the version's suffix, and only in an interactive fish", () => {
  const asks = (v: string) => run([SHELL_BIN.fish!, "--no-config", "-c", "source $argv[1]; __bubo_fish_steps_aside $argv[2]; and echo yes; or echo no", scriptFile("fish"), v]).out.trim();
  for (const v of ["3.6.0", "3.7.1", "3.7.0-123-gabc", "4.0b1", "4.8.1", "10.0"]) expect([v, asks(v)]).toEqual([v, "yes"]);
  for (const v of ["3.3.1", "3.5.9", "2.7.1", "", "x"]) expect([v, asks(v)]).toEqual([v, "no"]);
  // A script (not interactive) that sources the file finds fish's own ssh lines as they were, with Bubo's added.
  const specs = (src: string) => run([SHELL_BIN.fish!, "--no-config", "-c", `${FISH_OWN}; ${src}; complete -C 'ssh -p ' >/dev/null; complete -c ssh`, scriptFile("fish")]).out.trimEnd().split("\n");
  const plain = specs("true"), sourced = specs("source $argv[1]");
  expect(plain.length).toBeGreaterThan(5);
  expect(sourced.filter(l => !l.includes("__bubo"))).toEqual(plain);
  expect(sourced.filter(l => l.includes("__bubo")).map(l => l.includes("__bubo_candidates") && l.includes("__bubo_is_bubo"))).toEqual([true]);
});
fishTest("installed in conf.d, with fish's configuration read as usual: after the Bubo host only Bubo's", () => {
  const confd = join(home, ".config", "fish", "conf.d");
  mkdirSync(confd, { recursive: true });
  writeFileSync(join(confd, "bubo.fish"), readFileSync(scriptFile("fish")));
  try {
    const complete = (line: string) => { const r = run([SHELL_BIN.fish!, "-i", "-c", "complete -C $argv[1]", line]); expect(r.err).toBe(""); return r.out.trimEnd().split("\n"); };
    const bubo = complete("ssh -p 2222 bubo.example.com completions ");
    const want = ["install\tan installer: pipe it to sh", "zsh", "fish", "bash"];
    if (fishStepsAside()) expect(bubo).toEqual(want); else for (const w of want) expect(bubo).toContain(w);
    expect(complete("ssh other.example.com l").some(l => l.endsWith("\tCommand to run"))).toBe(true);
    expect(complete("ssh -").some(l => l.startsWith("-p\t"))).toBe(true);
  } finally {
    rmSync(join(home, ".config"), { recursive: true, force: true });
  }
});
fishTest("version hint: asked once a day in the background, shown when sourced", () => {
  rmSync(join(cache, "bubo", "checked-bubo.example.com"));
  fishComplete("ssh -p 2222 bubo.example.com posts --feed ");
  const file = join(cache, "bubo", "commands-bubo.example.com");
  for (let i = 0; i < 50 && !existsSync(file); i++) Bun.sleepSync(50);
  expect(readFileSync(file, "utf8")).toBe("abcdef012345\n");
  expect(readFileSync(join(cache, "bubo", "checked-bubo.example.com"), "utf8")).toBe(today + "\n");
  const shown = run([SHELL_BIN.fish!, "--no-config", "-i", "-c", "source $argv[1]", scriptFile("fish")]);
  expect(shown.err).toContain("Bubo's commands have changed. Refresh completions: ssh -p 2222 bubo.example.com completions install fish --as reader | sh\n");
  expect(run([SHELL_BIN.fish!, "--no-config", "-c", "source $argv[1]", scriptFile("fish")]).err).toBe("");
  writeFileSync(file, OWN_DIGEST + "\n");
  expect(run([SHELL_BIN.fish!, "--no-config", "-i", "-c", "source $argv[1]", scriptFile("fish")]).err).toBe("");
});

// ── zsh ─────────────────────────────────────────────────────────────────
// A real interactive zsh with compinit, in a pseudo-terminal.

/** What the terminal showed after each typed line, by the line. */
const zshSession = (script: string, keys: string[], extra: Record<string, string> = {}) =>
  ptySession(`${SHELL_BIN.zsh} -f -i`, `PS1='> '; autoload -Uz compinit; compinit -u -D; source ${script}`, keys, extra);
const zshTest = (name: string, fn: () => void, timeout = 30_000) => test.skipIf(!SHELL_BIN.zsh)(`zsh: ${name}`, fn, timeout);

zshTest("commands, flags, a fixed list, and live values replacing the typed word", () => {
  const [po, host, flag, fixed, live] = zshSession(scriptFile("zsh"), [
    "ssh -p 2222 bubo.example.com po\t",
    "ssh -p 2222 bubo.example.com \t",
    "ssh -p 2222 bubo.example.com posts --f\t",
    "ssh -p 2222 bubo.example.com completions \t",
    "ssh -i k -p 2222 me@bubo.example.com posts --feed \t\t",
  ]);
  expect(po).toContain("ssh -p 2222 bubo.example.com posts ");
  expect(host).toMatch(/^completions -- shell completions/m);
  expect(flag).toContain("posts --feed ");
  expect(fixed).toMatch(/zsh +fish +bash|zsh\s+fish\s+bash/);
  expect(live).toContain("https://a.example/feed -- A Feed");
  expect(live).toContain("https://b.example/feed -- B $(touch PWNED) `touch PWNED`");
  expect(calls()).toContain(`${LOOKUP} -i k -p 2222 me@bubo.example.com __complete 'posts' '--feed' '='`);
  expect(existsSync(join(dir, "PWNED"))).toBe(false);
});
zshTest("a title fragment is replaced by the address", () => {
  const [fire] = zshSession(scriptFile("zsh"), ["ssh -p 2222 bubo.example.com posts --feed fire\t"], { FAKE_SSH_ONE: "1" });
  expect(fire.trimEnd()).toEndWith("posts --feed https://a.example/feed");
  expect(calls()).toEqual([`${LOOKUP} -p 2222 bubo.example.com __complete 'posts' '--feed' '=fire'`]);
});
zshTest("other hosts keep zsh's own ssh completion, press after press", () => {
  const [first, second, wrongPort, bubo] = zshSession(scriptFile("zsh"), ["ssh -\t", "ssh -\t", "ssh bubo.example.com po\t", "ssh -p 2222 bubo.example.com po\t"]);
  expect(first).toContain("specify port on remote host");
  expect(second).toContain("specify port on remote host");
  expect(wrongPort).not.toContain("list posts");
  expect(wrongPort).not.toContain("bubo.example.com posts ");
  expect(bubo).toContain("bubo.example.com posts ");
  expect(calls()).toEqual([]);
});
zshTest("a zsh with no rc file: sourcing starts the completion system itself", () => {
  const [po] = ptySession(`${SHELL_BIN.zsh} -f -i`, `PS1='> '; source ${scriptFile("zsh")}`, ["ssh -p 2222 bubo.example.com po\t"]);
  expect(po).toContain("bubo.example.com posts ");
});
// The completion functions called directly, with compadd standing in (it prints the addresses offered),
// so the time can be measured. Its arguments: the script, then the words of the line.
const ZDRIVE = join(dir, "zdrive.zsh");
writeFileSync(ZDRIVE, `compdef() { : }\nsource $1; shift\ncompadd() { local a; for a in "$@"; do [[ $a == https://* ]] && print -r -- $a; done }\n_ssh() { : }\nwords=("$@"); CURRENT=$#; PREFIX=\${words[CURRENT]}\n_bubo_ssh\n`);

zshTest("only the options a lookup can use are copied into it; a hang is stopped at 3 seconds", () => {
  const driver = ZDRIVE;
  const line = ["ssh", "-N", "-L", "1:2:3", "-i", "k", "-p", "2222", "bubo.example.com", "posts", "--feed", ""];
  expect(run([SHELL_BIN.zsh!, "-f", driver, scriptFile("zsh"), ...line]).out.trim().split("\n")).toEqual(["https://a.example/feed", "https://b.example/feed"]);
  expect(calls()).toEqual([`${LOOKUP} -i k -p 2222 bubo.example.com __complete 'posts' '--feed' '='`]);
  let start = Date.now();
  expect(run([SHELL_BIN.zsh!, "-f", driver, scriptFile("zsh"), ...line], { ...NO_TIMEOUT, FAKE_SSH_SLEEP: "30" }).out).toBe("");
  expect(Date.now() - start).toBeLessThan(4500);
  start = Date.now();
  expect(run([SHELL_BIN.zsh!, "-f", driver, scriptFile("zsh"), ...line], NO_TIMEOUT).out).toContain("https://a.example/feed");
  expect(Date.now() - start).toBeLessThan(1500);
}, 15_000);
zshTest("sourcing data full of shell syntax runs none of it", () => {
  const script = join(dir, "hostile.zsh");
  writeFileSync(script, zshScript(HOSTILE_INPUT));
  const [host] = zshSession(script, ["ssh -p 2222 bubo.example.com \t"]);
  expect(host).toContain("evil");
  expect(existsSync(join(dir, "PWNED"))).toBe(false);
});
zshTest("version hint: shown when sourced and the commands differ, not when they match", () => {
  writeFileSync(join(cache, "bubo", "commands-bubo.example.com"), "abcdef012345\n");
  const shown = run([SHELL_BIN.zsh!, "-f", "-i", "-c", `source ${scriptFile("zsh")}`]);
  expect(shown.err).toContain("Bubo's commands have changed. Refresh completions: ssh -p 2222 bubo.example.com completions install zsh --as reader | sh\n");
  expect(run([SHELL_BIN.zsh!, "-f", "-c", `source ${scriptFile("zsh")}`]).err).toBe("");
  writeFileSync(join(cache, "bubo", "commands-bubo.example.com"), OWN_DIGEST + "\n");
  expect(run([SHELL_BIN.zsh!, "-f", "-i", "-c", `source ${scriptFile("zsh")}`]).err).toBe("");
});
zshTest("version hint: asked once a day in the background", () => {
  rmSync(join(cache, "bubo", "checked-bubo.example.com"));
  zshSession(scriptFile("zsh"), ["ssh -p 2222 bubo.example.com posts --feed \t", "ssh -p 2222 bubo.example.com posts --feed \t"]);
  expect(readFileSync(join(cache, "bubo", "commands-bubo.example.com"), "utf8")).toBe("abcdef012345\n");
  expect(calls().filter(c => c.endsWith("__complete '--version'"))).toHaveLength(1);
});

// ── connection sharing, in every shell ──────────────────────────────────

/** The values one shell offers for a line, with `extra` in its environment (fish's own file suggestions left out). */
type Offered = (line: string, extra: Record<string, string>) => string[];
const SHARERS: { name: string; skip: boolean; offered: Offered }[] = [
  ...BASHES.map(bash => ({
    name: `bash ${new TextDecoder().decode(Bun.spawnSync([bash, "-c", "echo $BASH_VERSION"]).stdout).trim()}`,
    skip: false,
    offered: (line: string, extra: Record<string, string>) => bashComplete(bash, line, extra).replies,
  })),
  { name: "fish", skip: !SHELL_BIN.fish, offered: (line, extra) => fishComplete(line, extra).lines.map(l => l.split("\t")[0]!).filter(v => v.startsWith("https://")) },
  { name: "zsh", skip: !SHELL_BIN.zsh, offered: (line, extra) => run([SHELL_BIN.zsh!, "-f", ZDRIVE, scriptFile("zsh"), ...line.split(" ")], extra).out.trim().split("\n") },
];
const FEEDS = ["https://a.example/feed", "https://b.example/feed"];

for (const { name, skip, offered } of SHARERS) {
  const t = (title: string, fn: () => void) => test.skipIf(skip)(`${name}: ${title}`, fn, 15_000);

  t("with ~/.ssh, the lookup and the digest check share one connection, named in ~/.ssh", () => {
    rmSync(join(cache, "bubo", "checked-bubo.example.com"));
    expect(offered("ssh -i k -p 2222 bubo.example.com posts --feed ", { HOME: SSH_HOME })).toEqual(FEEDS);
    for (let i = 0; i < 50 && calls().length < 2; i++) Bun.sleepSync(50);
    const [lookup, digest] = calls();
    expect(lookup).toMatch(sharing(SSH_HOME));
    expect(lookup).toEndWith(" -o ControlPersist=60 -i k -p 2222 bubo.example.com __complete 'posts' '--feed' '='");
    expect(digest).toMatch(sharing(SSH_HOME));
    expect(digest).toEndWith(" -o ControlPersist=60 -i k -p 2222 bubo.example.com __complete '--version'");
    expect(controlPath(digest!)).toBe(controlPath(lookup!));
  });
  t("no ~/.ssh, a socket path over 80 characters, a blank in it, or no cksum: no sharing, and the values still come", () => {
    for (const extra of [{ HOME: home }, { HOME: LONG_HOME }, { HOME: SPACED_HOME }, { HOME: SSH_HOME, ...NO_TIMEOUT }]) {
      rmSync(log, { force: true });
      expect(offered("ssh -p 2222 bubo.example.com posts --feed ", extra)).toEqual(FEEDS);
      expect(calls()).toEqual([`${LOOKUP} -p 2222 bubo.example.com __complete 'posts' '--feed' '='`]);
    }
  });
  t("each host as typed and each identity gets its own connection; the same line, the same one", () => {
    const lines = [
      "ssh -i k -p 2222 bubo.example.com posts --feed ",
      "ssh -i k -p 2222 bubo.example.com posts --feed ",
      "ssh -i k -p 2222 reader posts --feed ",
      "ssh -i j -p 2222 bubo.example.com posts --feed ",
    ];
    for (const line of lines) expect(offered(line, { HOME: SSH_HOME })).toEqual(FEEDS);
    const made = calls();
    expect(made).toHaveLength(4);
    for (const c of made) expect(c).toMatch(sharing(SSH_HOME));
    const [same, again, alias, key] = made.map(controlPath);
    expect(again).toBe(same);
    expect(alias).not.toBe(same);
    expect(key).not.toBe(same);
    expect(key).not.toBe(alias);
  });
}

// ── a flag that changes what the words after the command mean ─────────

// Admin bulk mode in miniature: with --from - on the line every <who> comes from
// stdin, so set's first word is the standing and the rest are the note, and
// comp takes note words only. Each script must read that from its data, not
// offer the standings (or ask the server for a <who>) where a note word goes.
const NOTE_WORDS = { name: "note", optional: true, repeat: true };
const STANDINGS = { name: "standing", optional: true, values: ["comp", "free", "blocked"] };
const BULK_TREE: Command[] = [
  { name: "set", summary: "set a standing", args: [{ name: "who", optional: true, values: { live: "who" } }, STANDINGS, NOTE_WORDS],
    flags: [{ name: "--from", values: ["-"], summary: "one <who> per stdin line", argsWhenGiven: [STANDINGS, NOTE_WORDS] }] },
  { name: "comp", summary: "comp an account", args: [{ name: "who", optional: true, values: { live: "who" } }, NOTE_WORDS],
    flags: [{ name: "--from", values: ["-"], summary: "one <who> per stdin line", argsWhenGiven: [NOTE_WORDS] }] },
];
const BULK_INPUT = { data: scriptData(BULK_TREE), connect: { hosts: ["bubo.example.com"], port: "2222" }, installLine: "x" };
/** The line typed, and what Tab offers there (the server is never asked). */
const BULK_CASES: [string, string[]][] = [
  ["set alice ", ["comp", "free", "blocked"]],
  ["set --from - ", ["comp", "free", "blocked"]],
  ["set --from - comp ", []],
  ["set --from - comp pals ", []],
  ["set --from=- comp ", []],
  ["set comp --from - ", []],
  ["comp --from - ", []],
  ["comp --from - pals ", []],
];
// The zsh completion function called directly, compadd printing every candidate it is given.
const ZWORDS = join(dir, "zwords.zsh");
writeFileSync(ZWORDS, `compdef() { : }\nsource $1; shift\ncompadd() { while (( $# )) && [[ $1 != -- ]]; do shift; done; shift; local a; for a in "$@"; do print -r -- $a; done }\n_ssh() { : }\nwords=("$@"); CURRENT=$#; PREFIX=\${words[CURRENT]}\n_bubo_ssh\n`);
const BULK_SHELLS: { name: string; skip: boolean; offered: (line: string) => string[] }[] = [
  ...BASHES.map(bash => ({
    name: `bash ${new TextDecoder().decode(Bun.spawnSync([bash, "-c", "echo $BASH_VERSION"]).stdout).trim()}`,
    skip: false,
    offered: (line: string) => { const path = join(dir, "bulk.bash"); writeFileSync(path, bashScript(BULK_INPUT)); return bashComplete(bash, line, {}, path).replies; },
  })),
  { name: "fish", skip: !SHELL_BIN.fish, offered: (line: string) => {
    const path = join(dir, "bulk.fish"), none = join(dir, "none.fish");
    writeFileSync(path, fishScript(BULK_INPUT)); writeFileSync(none, "");
    const got = fishComplete(line, {}, path).lines;
    const own = fishStepsAside() ? new Set<string>() : new Set(fishComplete(line, {}, none).lines);   // before fish 3.6, fish's own follow Bubo's
    return got.filter(l => !own.has(l)).map(l => l.split("\t")[0]!);
  } },
  { name: "zsh", skip: !SHELL_BIN.zsh, offered: (line: string) => {
    const path = join(dir, "bulk.zsh"); writeFileSync(path, zshScript(BULK_INPUT));
    const out = run([SHELL_BIN.zsh!, "-f", ZWORDS, path, ...line.split(" ")]).out;
    return out === "" ? [] : out.trimEnd().split("\n");
  } },
];
for (const { name, skip, offered } of BULK_SHELLS) {
  test.skipIf(skip)(`${name}: with a flag that changes the words, Tab offers what they now mean, from the data`, () => {
    for (const [line, want] of BULK_CASES) expect([line, offered(`ssh -p 2222 bubo.example.com ${line}`)]).toEqual([line, want]);
    expect(calls()).toEqual([]);
  }, 15_000);
}

// ── the installer, `completions install | sh` ───────────────────────────

/** sh as the system has it, and dash where it is installed (Debian's sh). */
const SHS = [...new Set(["sh", "dash"].map(s => Bun.which(s)).filter((s): s is string => !!s).map(s => realpathSync(s)))];
const installer = (args: string[] = []) => cmdCompletions(LOCAL_CONTEXT, { shell: args[0], install: true, aliases: ["reader"] }, CONNECT) as string;
const script = (shell: string) => cmdCompletions(LOCAL_CONTEXT, { shell, aliases: ["reader"] }, CONNECT) as string;
const PLACES: Record<string, { file: string; rc?: string; line?: string }> = {
  zsh: { file: ".bubo-completion.zsh", rc: ".zshrc", line: "source ~/.bubo-completion.zsh" },
  fish: { file: ".config/fish/conf.d/bubo.fish" },
  bash: { file: ".bubo-completion.bash", rc: ".bashrc", line: "source ~/.bubo-completion.bash" },
};
/** Every file under `root`, as paths relative to it. */
const filesUnder = (root: string): string[] => {
  const p = Bun.spawnSync(["find", root, "-type", "f"]);
  return p.stdout.toString().split("\n").filter(Boolean).map(f => f.slice(root.length + 1)).sort();
};

/** A directory holding a fake `uname` that prints `name`, put first on PATH so the installer sees that system. */
const unameDir = (name: string) => {
  const d = join(dir, `uname-${name}`);
  if (!existsSync(d)) {
    mkdirSync(d);
    writeFileSync(join(d, "uname"), `#!/bin/sh\necho ${name}\n`);
    chmodSync(join(d, "uname"), 0o755);
  }
  return d;
};

for (const sh of SHS) {
  const fresh = () => realpathSync(mkdtempSync(join(dir, "install-")));
  const install = (h: string, text: string, extra: Record<string, string> = {}, system = "Linux") => {
    const p = Bun.spawnSync([sh], { cwd: dir, env: { PATH: `${unameDir(system)}:${process.env.PATH!}`, HOME: h, ...extra }, stdin: Buffer.from(text), stdout: "pipe", stderr: "pipe" });
    return { out: p.stdout.toString(), err: p.stderr.toString(), code: p.exitCode };
  };
  const t = (name: string, fn: () => void) => test(`installer, ${sh}: ${name}`, fn, 15_000);

  for (const shell of ["zsh", "fish", "bash"]) {
    t(`$SHELL ${shell}: the script lands where the manual line puts it, and its rc line is added once`, () => {
      const h = fresh();
      const place = PLACES[shell]!;
      for (let i = 0; i < 2; i++) {
        const r = install(h, installer(), { SHELL: `/usr/local/bin/${shell}` });
        expect(r.err).toBe("");
        expect(r.code).toBe(0);
        expect(r.out).toBe(`Wrote ~/${place.file}${place.rc ? ` and added it to ~/${place.rc}` : ""}.\nOpen a new terminal to use it.\n`);
        expect(r.out).toContain("Open a new terminal");
      }
      expect(readFileSync(join(h, place.file), "utf8")).toBe(script(shell));
      if (place.rc) expect(readFileSync(join(h, place.rc), "utf8")).toBe(place.line + "\n");
      expect(filesUnder(h)).toEqual([place.file, ...(place.rc ? [place.rc] : [])].sort());
    });
  }
  t("a named shell wins over $SHELL, and an rc file with no last newline gets one first", () => {
    const h = fresh();
    writeFileSync(join(h, ".zshrc"), "autoload -Uz compinit; compinit");
    const r = install(h, installer(["zsh"]), { SHELL: "/bin/tcsh" });
    expect(r.code).toBe(0);
    expect(readFileSync(join(h, ".bubo-completion.zsh"), "utf8")).toBe(script("zsh"));
    expect(readFileSync(join(h, ".zshrc"), "utf8")).toBe("autoload -Uz compinit; compinit\nsource ~/.bubo-completion.zsh\n");
  });
  t("an rc file that already sources it is left as it is", () => {
    const h = fresh();
    writeFileSync(join(h, ".bashrc"), "source ~/.bubo-completion.bash\nalias ll='ls -l'\n");
    expect(install(h, installer(["bash"])).code).toBe(0);
    expect(readFileSync(join(h, ".bashrc"), "utf8")).toBe("source ~/.bubo-completion.bash\nalias ll='ls -l'\n");
  });
  t("a shell it does not know: one line naming the shells, exit 1, nothing written", () => {
    const h = fresh();
    for (const shell of ["/bin/tcsh", ""]) {
      const r = install(h, installer(), { SHELL: shell });
      expect(r.code).toBe(1);
      expect(r.out).toBe("");
      expect(r.err).toBe(`Tab completion works in zsh, fish and bash. Name yours: ${CONNECT} completions install zsh --as reader\n`);
    }
    expect(filesUnder(h)).toEqual([]);
  });
  t("a destination that is a symlink stays one, and the file it points to gets the script", () => {
    const h = fresh();
    mkdirSync(join(h, "dotfiles"));
    writeFileSync(join(h, "dotfiles/bubo.zsh"), "# the old one\n");
    symlinkSync(join(h, "dotfiles/bubo.zsh"), join(h, ".bubo-completion.zsh"));
    const r = install(h, installer(["zsh"]));
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(lstatSync(join(h, ".bubo-completion.zsh")).isSymbolicLink()).toBe(true);
    expect(readFileSync(join(h, "dotfiles/bubo.zsh"), "utf8")).toBe(script("zsh"));
    expect(filesUnder(h)).toEqual([".zshrc", "dotfiles/bubo.zsh"]);
  });
  t("zsh: the source line goes in $ZDOTDIR/.zshrc; the script stays in $HOME", () => {
    const h = fresh();
    mkdirSync(join(h, ".zsh"));
    const r = install(h, installer(["zsh"]), { ZDOTDIR: join(h, ".zsh") });
    expect(r.err).toBe("");
    expect(r.out).toBe("Wrote ~/.bubo-completion.zsh and added it to ~/.zsh/.zshrc.\nOpen a new terminal to use it.\n");
    expect(readFileSync(join(h, ".zsh/.zshrc"), "utf8")).toBe("source ~/.bubo-completion.zsh\n");
    expect(filesUnder(h)).toEqual([".bubo-completion.zsh", ".zsh/.zshrc"]);
  });
  t("zsh: a $ZDOTDIR that does not exist yet is made for its .zshrc", () => {
    const h = fresh();
    const r = install(h, installer(["zsh"]), { ZDOTDIR: join(h, "cfg/zsh") });
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toBe("Wrote ~/.bubo-completion.zsh and added it to ~/cfg/zsh/.zshrc.\nOpen a new terminal to use it.\n");
    expect(readFileSync(join(h, "cfg/zsh/.zshrc"), "utf8")).toBe("source ~/.bubo-completion.zsh\n");
    expect(filesUnder(h)).toEqual([".bubo-completion.zsh", "cfg/zsh/.zshrc"]);
  });
  t("fish: the script goes under $XDG_CONFIG_HOME, named in full when it is outside $HOME", () => {
    const h = fresh();
    let r = install(h, installer(["fish"]), { XDG_CONFIG_HOME: join(h, "cfg") });
    expect(r.out).toBe("Wrote ~/cfg/fish/conf.d/bubo.fish.\nOpen a new terminal to use it.\n");
    expect(readFileSync(join(h, "cfg/fish/conf.d/bubo.fish"), "utf8")).toBe(script("fish"));
    const elsewhere = fresh();
    r = install(h, installer(["fish"]), { XDG_CONFIG_HOME: elsewhere });
    expect(r.out).toBe(`Wrote ${elsewhere}/fish/conf.d/bubo.fish.\nOpen a new terminal to use it.\n`);
    expect(filesUnder(h)).toEqual(["cfg/fish/conf.d/bubo.fish"]);
    expect(filesUnder(elsewhere)).toEqual(["fish/conf.d/bubo.fish"]);
  });
  t("bash on macOS: with no login file, ~/.bash_profile is made with the line too, once", () => {
    const h = fresh();
    for (let i = 0; i < 2; i++) {
      const r = install(h, installer(["bash"]), {}, "Darwin");
      expect(r.err).toBe("");
      expect(r.out).toBe("Wrote ~/.bubo-completion.bash and added it to ~/.bashrc and ~/.bash_profile.\nOpen a new terminal to use it.\n");
    }
    expect(readFileSync(join(h, ".bashrc"), "utf8")).toBe("source ~/.bubo-completion.bash\n");
    expect(readFileSync(join(h, ".bash_profile"), "utf8")).toBe("source ~/.bubo-completion.bash\n");
    expect(filesUnder(h)).toEqual([".bash_profile", ".bashrc", ".bubo-completion.bash"]);
  });
  t("bash on macOS: the first login file that exists gets the line, unless it reads ~/.bashrc", () => {
    // ~/.bash_login before ~/.profile, with no ~/.bash_profile
    let h = fresh();
    writeFileSync(join(h, ".bash_login"), "export A=1");
    writeFileSync(join(h, ".profile"), "export B=1\n");
    let r = install(h, installer(["bash"]), {}, "Darwin");
    expect(r.out).toBe("Wrote ~/.bubo-completion.bash and added it to ~/.bashrc and ~/.bash_login.\nOpen a new terminal to use it.\n");
    expect(readFileSync(join(h, ".bash_login"), "utf8")).toBe("export A=1\nsource ~/.bubo-completion.bash\n");
    expect(readFileSync(join(h, ".profile"), "utf8")).toBe("export B=1\n");
    expect(existsSync(join(h, ".bash_profile"))).toBe(false);
    // only ~/.profile
    h = fresh();
    writeFileSync(join(h, ".profile"), "export B=1\n");
    r = install(h, installer(["bash"]), {}, "Darwin");
    expect(r.out).toBe("Wrote ~/.bubo-completion.bash and added it to ~/.bashrc and ~/.profile.\nOpen a new terminal to use it.\n");
    expect(readFileSync(join(h, ".profile"), "utf8")).toBe("export B=1\n[ -z \"${BASH_VERSION:-}\" ] || source ~/.bubo-completion.bash\n");
    expect(existsSync(join(h, ".bash_profile"))).toBe(false);
    // a ~/.bash_profile that reads ~/.bashrc is left alone, and ~/.profile after it is not looked at
    h = fresh();
    const reads = "[ -f ~/.bashrc ] && . ~/.bashrc\n";
    writeFileSync(join(h, ".bash_profile"), reads);
    writeFileSync(join(h, ".profile"), "export B=1\n");
    r = install(h, installer(["bash"]), {}, "Darwin");
    expect(r.out).toBe("Wrote ~/.bubo-completion.bash and added it to ~/.bashrc.\nOpen a new terminal to use it.\n");
    expect(readFileSync(join(h, ".bash_profile"), "utf8")).toBe(reads);
    expect(readFileSync(join(h, ".profile"), "utf8")).toBe("export B=1\n");
  });
  t("bash elsewhere: no login file is touched", () => {
    const h = fresh();
    writeFileSync(join(h, ".profile"), "export B=1\n");
    const r = install(h, installer(["bash"]));
    expect(r.out).toBe("Wrote ~/.bubo-completion.bash and added it to ~/.bashrc.\nOpen a new terminal to use it.\n");
    expect(filesUnder(h)).toEqual([".bashrc", ".bubo-completion.bash", ".profile"]);
    expect(readFileSync(join(h, ".profile"), "utf8")).toBe("export B=1\n");
  });
  t("a copy cut short anywhere, or nothing at all, writes nothing and leaves an installed script alone", () => {
    const h = fresh();
    mkdirSync(join(h, ".config/fish/conf.d"), { recursive: true });
    writeFileSync(join(h, ".config/fish/conf.d/bubo.fish"), "# the installed one\n");
    const full = installer();
    const cuts = [0, 1, 40, 500, ...Array.from({ length: 12 }, (_, i) => Math.floor(full.length * (i + 1) / 13)), full.length - 30, full.length - 5, full.length - 2];
    for (const shell of ["zsh", "fish", "bash"]) {
      for (const cut of cuts) {
        const r = install(h, full.slice(0, cut), { SHELL: `/bin/${shell}` }, "Darwin");
        expect(r.out).toBe("");
        expect(filesUnder(h)).toEqual([".config/fish/conf.d/bubo.fish"]);
        expect(readFileSync(join(h, ".config/fish/conf.d/bubo.fish"), "utf8")).toBe("# the installed one\n");
      }
    }
  });
}

test("the installer's heredoc marker is never a line of the script it carries", () => {
  const text = cmdCompletions(LOCAL_CONTEXT, { shell: "zsh", install: true }, CONNECT) as string;
  const marker = /<<'([A-Z_]+)'/.exec(text)![1]!;
  expect(script("zsh").split("\n")).not.toContain(marker);
  // A script holding the usual marker gets a longer one.
  const odd = installScript([{ shell: "fish", script: "echo a\nBUBO_SCRIPT_END\necho b\n", file: { base: "home", path: "x.fish" } }], "r", "f");
  const h = realpathSync(mkdtempSync(join(dir, "install-")));
  const p = Bun.spawnSync(["sh"], { env: { PATH: process.env.PATH!, HOME: h, SHELL: "/bin/fish" }, stdin: Buffer.from(odd) });
  expect(p.exitCode).toBe(0);
  expect(readFileSync(join(h, "x.fish"), "utf8")).toBe("echo a\nBUBO_SCRIPT_END\necho b\n");
});
