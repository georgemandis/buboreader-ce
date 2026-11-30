import { test, expect } from "bun:test";
import { LOCAL_CONTEXT } from "../edition/context";
import { commandTree, findCommand } from "./registry";
import { cmdHelp, usageLine } from "./help";

test("help lists every visible command with its summary", () => {
  const lines = (cmdHelp(LOCAL_CONTEXT, []) as string).split("\n");
  const tree = commandTree(LOCAL_CONTEXT);
  tree.forEach((c, i) => expect(lines[i]).toMatch(new RegExp(`^${c.name} +${c.summary.replace(/[().]/g, "\\$&")}$`)));
  expect(lines.at(-1)).toContain("help <command>");
  expect(lines.some(l => l.includes("__complete"))).toBe(false);
});
test("help <command> prints its usage", () => {
  expect((cmdHelp(LOCAL_CONTEXT, ["mark"]) as string).split("\n")[0]).toBe("Usage: mark <id>… [--unread]");
  const posts = cmdHelp(LOCAL_CONTEXT, ["posts"]) as string;
  expect(posts.split("\n")[0]).toBe("Usage: posts [--all] [--starred] [--feed <address or name>] [--limit <N>] [--json]");
  expect(posts).toMatch(/^  --feed <address or name> +one feed$/m);
});
test("usage lines: optional, repeatable, and a command that only has subcommands", () => {
  expect(usageLine(["help"], findCommand(commandTree(LOCAL_CONTEXT), ["help"])!)).toBe("Usage: help [command…]");
  expect(usageLine(["import"], findCommand(commandTree(LOCAL_CONTEXT), ["import"])!)).toBe("Usage: import [url]");
  expect(usageLine(["group"], { name: "group", summary: "s", subcommands: [{ name: "one", summary: "s" }] })).toBe("Usage: group <command>");
  // A command that also runs on its own: the subcommand is optional.
  expect(usageLine(["group"], { name: "group", summary: "s", run: () => "", subcommands: [{ name: "one", summary: "s" }] })).toBe("Usage: group [command]");
});
test("help for a command you cannot see is the same as one that does not exist", () => {
  expect(cmdHelp(LOCAL_CONTEXT, ["keys"])).toEqual({ denied: "No such command: keys" });
  expect(cmdHelp(LOCAL_CONTEXT, ["nope"])).toEqual({ denied: "No such command: nope" });
  expect(cmdHelp(LOCAL_CONTEXT, ["__complete"])).toEqual({ denied: "No such command: __complete" });
});
