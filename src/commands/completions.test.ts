import { test, expect } from "bun:test";
import { LOCAL_CONTEXT } from "../edition/context";
import { commandTree, findCommand } from "./registry";
import { parseConnect } from "./connect";
import { scriptData } from "./script-data";
import { cmdCompletions } from "./completions";
import { openDatabase } from "../db/database";
import { runCli } from "../cli";

const CONNECT = "ssh -p 2222 bubo.example.com";

test("parseConnect", () => {
  expect(parseConnect("ssh -p 2222 bubo.example.com")).toEqual({ hosts: ["bubo.example.com"], port: "2222" });
  expect(parseConnect("ssh bubo")).toEqual({ hosts: ["bubo"] });
  expect(parseConnect("ssh me@bubo.example.com")).toEqual({ hosts: ["bubo.example.com"] });
  expect(parseConnect("ssh -p2222 -i ~/.ssh/k -4 bubo.example.com")).toEqual({ hosts: ["bubo.example.com"], port: "2222" });
});

test("scriptData: one tab-separated line per command, flag and argument", () => {
  const lines = scriptData(commandTree(LOCAL_CONTEXT)).split("\n");
  expect(lines).toContain("\tc\tposts\t\t" + findCommand(commandTree(LOCAL_CONTEXT), ["posts"])!.summary);
  expect(lines.find(l => l.startsWith("posts\tf\t--feed\t"))!.split("\t")[3]).toBe("@");
  expect(lines.find(l => l.startsWith("posts\tf\t--limit\t"))!.split("\t")[3]).toBe("=");
  expect(lines.find(l => l.startsWith("completions\ta\t"))!.split("\t")[3]).toBe("zsh,fish,bash");
  expect(lines.every(l => l.split("\t").length === 5)).toBe(true);
  expect(lines.some(l => l.includes("__complete"))).toBe(false);
});

test("scriptData: a repeating argument says so, and a plain flag has no values", () => {
  const lines = scriptData(commandTree(LOCAL_CONTEXT)).split("\n");
  expect(lines).toContain("mark\ta\tid\t@\trepeat");
  expect(lines).toContain("read\ta\tid\t@\t");
  expect(lines).toContain("posts\tf\t--json\t\tas JSON");
});

test("no shell: the one-line installer first, then install lines for all three, using the connect line", () => {
  const out = cmdCompletions(LOCAL_CONTEXT, {}, CONNECT) as string;
  expect(out.indexOf(`${CONNECT} completions install | sh`)).toBeLessThan(out.indexOf("completions fish >"));
  expect(out).toContain(`${CONNECT} completions fish > ~/.config/fish/conf.d/bubo.fish`);
  expect(out).toContain(`${CONNECT} completions zsh > ~/.bubo-completion.zsh`);
  expect(out).toContain(`${CONNECT} completions bash > ~/.bubo-completion.bash`);
});

test("an unknown shell is refused", () => {
  expect(cmdCompletions(LOCAL_CONTEXT, { shell: "tcsh" }, CONNECT)).toEqual({ denied: "Unknown shell: tcsh. Shells: zsh, fish, bash" });
  expect(cmdCompletions(LOCAL_CONTEXT, { shell: "constructor" }, CONNECT)).toEqual({ denied: "Unknown shell: constructor. Shells: zsh, fish, bash" });
});

test("words that do not fit get the usage line of the command reached", async () => {
  const db = openDatabase(":memory:");
  expect(await runCli(db, "u", ["completions", "fish", "--as"])).toEqual({ denied: "--as needs a value\nUsage: completions [shell] [--as <alias>]" });
  expect(await runCli(db, "u", ["completions", "fish", "zsh"])).toEqual({ denied: "Unexpected: zsh\nUsage: completions [shell] [--as <alias>]" });
  expect(await runCli(db, "u", ["completions", "install", "fish", "zsh"])).toEqual({ denied: "Unexpected: zsh\nUsage: completions install [shell] [--as <alias>]" });
  expect(await runCli(db, "u", ["completions", "fish", "install"])).toEqual({ denied: "Unexpected: install\nUsage: completions [shell] [--as <alias>]" });
  expect(await runCli(db, "u", ["completions", "--bogus"])).toEqual({ denied: "Unknown flag: --bogus\nUsage: completions [shell] [--as <alias>]" });
});

test("through the command line: --as in any position, repeated, in order; install names its shell", async () => {
  const db = openDatabase(":memory:");
  const s = await runCli(db, "u", ["completions", "--as", "reader", "fish", "--as=r2"]) as string;
  expect(s).toMatch(/^set -g __bubo_hosts '[^']+' 'reader' 'r2'$/m);
  expect(await runCli(db, "u", ["completions", "install", "fish", "--as", "reader"])).toBe(cmdCompletions(LOCAL_CONTEXT, { shell: "fish", install: true, aliases: ["reader"] }) as string);
  expect(await runCli(db, "u", ["completions"])).toBe(cmdCompletions(LOCAL_CONTEXT, {}) as string);
});

test("--as takes a host alias and nothing else, for a script and for the installer", async () => {
  const db = openDatabase(":memory:");
  for (const bad of ["x\ntouch INJECTED #", "x'y", "a b", "-oProxyCommand=x", "$(id)", "a;b", "x`y`"]) {
    expect(await runCli(db, "u", ["completions", "zsh", "--as", bad]), bad).toEqual({ denied: "--as takes a host alias\nUsage: completions [shell] [--as <alias>]" });
    expect(await runCli(db, "u", ["completions", "install", "zsh", "--as", "ok", "--as", bad]), bad).toEqual({ denied: "--as takes a host alias\nUsage: completions install [shell] [--as <alias>]" });
    expect(cmdCompletions(LOCAL_CONTEXT, { shell: "fish", aliases: [bad] }, CONNECT)).toEqual({ denied: "--as takes a host alias" });
  }
  for (const good of ["reader", "bubo.example.com", "my_host-2", "10.0.0.2", "_x"]) {
    expect(typeof await runCli(db, "u", ["completions", "install", "zsh", "--as", good]), good).toBe("string");
  }
});

test("completions --as x install is the installer, the way Tab reads it", async () => {
  const db = openDatabase(":memory:");
  expect(await runCli(db, "u", ["completions", "--as", "reader", "install", "fish"])).toBe(cmdCompletions(LOCAL_CONTEXT, { shell: "fish", install: true, aliases: ["reader"] }) as string);
  expect(await runCli(db, "u", ["completions", "--as=reader", "install"])).toBe(cmdCompletions(LOCAL_CONTEXT, { install: true, aliases: ["reader"] }) as string);
});

test("install: an unknown shell is refused; a named one carries only its own script", () => {
  expect(cmdCompletions(LOCAL_CONTEXT, { shell: "tcsh", install: true }, CONNECT)).toEqual({ denied: "Unknown shell: tcsh. Shells: zsh, fish, bash" });
  const fish = cmdCompletions(LOCAL_CONTEXT, { shell: "fish", install: true }, CONNECT) as string;
  expect(fish).toContain(cmdCompletions(LOCAL_CONTEXT, { shell: "fish" }, CONNECT) as string);
  expect(fish).not.toContain("_bubo_hosts=(");
  const all = cmdCompletions(LOCAL_CONTEXT, { install: true }, CONNECT) as string;
  for (const shell of ["zsh", "fish", "bash"]) expect(all).toContain(cmdCompletions(LOCAL_CONTEXT, { shell }, CONNECT) as string);
  expect(all.trimEnd().split("\n").at(-1)).toBe("_bubo_install");
});

test("--as adds hosts", () => {
  const s = cmdCompletions(LOCAL_CONTEXT, { shell: "fish", aliases: ["reader", "r2"] }, CONNECT) as string;
  expect(s).toContain("set -g __bubo_hosts 'bubo.example.com' 'reader' 'r2'");
  expect(s).toContain("set -g __bubo_refresh 'ssh -p 2222 bubo.example.com completions install fish --as reader --as r2 | sh'");
});

test("each shell's script carries the data, the port and the version", () => {
  for (const shell of ["zsh", "fish", "bash"]) {
    const s = cmdCompletions(LOCAL_CONTEXT, { shell }, CONNECT) as string;
    expect(s).toContain(scriptData(commandTree(LOCAL_CONTEXT)).split("\n")[0]!);
    expect(s).toContain("'2222'");
  }
});

test("through the command line: help and completions answer", async () => {
  const db = openDatabase(":memory:");
  expect(await runCli(db, "u", ["help", "mark"])).toStartWith("Usage: mark <id>… [--unread]");
  expect(await runCli(db, "u", ["help", "nope"])).toEqual({ denied: "No such command: nope" });
  expect(await runCli(db, "u", ["completions", "tcsh"])).toEqual({ denied: "shell is one of: zsh, fish, bash\nUsage: completions [shell] [--as <alias>]" });
  expect(await runCli(db, "u", ["completions", "install", "tcsh"])).toEqual({ denied: "shell is one of: zsh, fish, bash\nUsage: completions install [shell] [--as <alias>]" });
  expect(await runCli(db, "u", ["completions", "bash"])).toContain("complete ");
});
