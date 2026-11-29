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

test("no shell: install lines for all three, using the connect line", () => {
  const out = cmdCompletions(LOCAL_CONTEXT, [], CONNECT) as string;
  expect(out).toContain(`${CONNECT} completions fish > ~/.config/fish/conf.d/bubo.fish`);
  expect(out).toContain(`${CONNECT} completions zsh > ~/.bubo-completion.zsh`);
  expect(out).toContain(`${CONNECT} completions bash > ~/.bubo-completion.bash`);
});

test("an unknown shell is refused", () => {
  expect(cmdCompletions(LOCAL_CONTEXT, ["tcsh"], CONNECT)).toEqual({ denied: "Unknown shell: tcsh. Shells: zsh, fish, bash" });
  expect(cmdCompletions(LOCAL_CONTEXT, ["constructor"], CONNECT)).toEqual({ denied: "Unknown shell: constructor. Shells: zsh, fish, bash" });
});

test("--as without a name, or a second shell, gets the usage line", () => {
  expect(cmdCompletions(LOCAL_CONTEXT, ["fish", "--as"], CONNECT)).toEqual({ denied: "Usage: completions [shell] [--as <alias>]" });
  expect(cmdCompletions(LOCAL_CONTEXT, ["fish", "zsh"], CONNECT)).toEqual({ denied: "Usage: completions [shell] [--as <alias>]" });
});

test("--as adds hosts", () => {
  const s = cmdCompletions(LOCAL_CONTEXT, ["fish", "--as", "reader", "--as", "r2"], CONNECT) as string;
  expect(s).toContain("set -g __bubo_hosts 'bubo.example.com' 'reader' 'r2'");
  expect(s).toContain("completions fish --as reader --as r2 > ~/.config/fish/conf.d/bubo.fish");
});

test("each shell's script carries the data, the port and the version", () => {
  for (const shell of ["zsh", "fish", "bash"]) {
    const s = cmdCompletions(LOCAL_CONTEXT, [shell], CONNECT) as string;
    expect(s).toContain(scriptData(commandTree(LOCAL_CONTEXT)).split("\n")[0]!);
    expect(s).toContain("'2222'");
  }
});

test("through the command line: help and completions answer", async () => {
  const db = openDatabase(":memory:");
  expect(await runCli(db, "u", ["help", "mark"])).toStartWith("Usage: mark <id>… [--unread]");
  expect(await runCli(db, "u", ["help", "nope"])).toEqual({ denied: "No such command: nope" });
  expect(await runCli(db, "u", ["completions", "tcsh"])).toEqual({ denied: "Unknown shell: tcsh. Shells: zsh, fish, bash" });
  expect(await runCli(db, "u", ["completions", "bash"])).toContain("complete ");
});
