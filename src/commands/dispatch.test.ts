import { test, expect } from "bun:test";
import { openDatabase } from "../db/database";
import { LOCAL_CONTEXT } from "../edition/context";
import { commandTree, type Command, type Invocation } from "./registry";
import { dispatch } from "./dispatch";

const db = openDatabase(":memory:");
const ran: string[] = [];
const echo = (inv: Invocation) => { ran.push(inv.path.join(" ")); return JSON.stringify({ path: inv.path, args: inv.args, flags: inv.flags, stdin: inv.stdin ?? null }); };

const TREE: Command[] = [
  { name: "pub", summary: "s", args: [{ name: "word", optional: true }], flags: [{ name: "--json" }, { name: "--as", value: "a", repeat: true }], run: echo },
  { name: "secret", summary: "s", visible: () => false, run: echo },
  { name: "guarded", summary: "s", visible: () => false, refusal: "Need the right key.",
    subcommands: [{ name: "x", summary: "s", run: echo }] },
  { name: "group", summary: "s", hint: "Try: group one <name>",
    subcommands: [
      { name: "one", summary: "s", args: [{ name: "name" }], run: echo },
      { name: "two", summary: "s", run: echo },
      { name: "hush", summary: "s", visible: () => false, run: echo },
      { name: "deep", summary: "s", subcommands: [{ name: "leaf", summary: "s", run: echo }] },
    ] },
  { name: "both", summary: "s", args: [{ name: "shell", optional: true }], flags: [{ name: "--as", value: "a", repeat: true }], run: echo,
    subcommands: [{ name: "sub", summary: "s", args: [{ name: "shell", optional: true }], flags: [{ name: "--as", value: "a", repeat: true }], run: echo }] },
  { name: "solo", summary: "s", run: echo,
    subcommands: [{ name: "open", summary: "s", run: echo }, { name: "shh", summary: "s", visible: () => false, run: echo }] },
  { name: "elsewhere", summary: "s", answeredElsewhere: true, run: echo },
  { name: "away", summary: "s", answeredElsewhere: true, refusal: "away is answered by another program." },
  { name: "veiled", summary: "s", subcommands: [{ name: "inner", summary: "s", visible: () => false, run: echo }] },
  { name: "veiledrun", summary: "s", run: echo, subcommands: [{ name: "inner", summary: "s", visible: () => false, run: echo }] },
  { name: "__hid", summary: "s", hidden: true, run: echo },
];
const AVAILABLE = "Available: pub, group, both, solo, elsewhere, away, veiled, veiledrun";
const go = (...words: string[]) => dispatch(db, "u", words, LOCAL_CONTEXT, undefined, undefined, TREE);
const parsed = async (...words: string[]) => JSON.parse(await go(...words) as string);

test("an unknown command is a refusal with today's text, from the real tree", async () => {
  const names = commandTree(LOCAL_CONTEXT).map(c => c.name).join(", ");
  expect(await dispatch(db, "u", ["nope"], LOCAL_CONTEXT)).toEqual({ denied: `Unknown command: nope\nAvailable: ${names}` });
  expect(await dispatch(db, "u", ["frobnicate"], LOCAL_CONTEXT)).toEqual({ denied: `Unknown command: frobnicate\nAvailable: ${names}` });
  expect(await dispatch(db, "u", ["__complete"], LOCAL_CONTEXT)).toEqual({ denied: `Unknown command: __complete\nAvailable: ${names}` });
});

test("a command the key cannot see, or a hidden one, is unknown and never runs", async () => {
  ran.length = 0;
  expect(await go("secret")).toEqual({ denied: `Unknown command: secret\n${AVAILABLE}` });
  expect(await go("__hid")).toEqual({ denied: `Unknown command: __hid\n${AVAILABLE}` });
  expect(ran).toEqual([]);
});

test("a command the key cannot see that has a refusal gives it, and its subcommands never run", async () => {
  ran.length = 0;
  expect(await go("guarded")).toEqual({ denied: "Need the right key." });
  expect(await go("guarded", "x")).toEqual({ denied: "Need the right key." });
  expect(await go("guarded", "x", "--bogus")).toEqual({ denied: "Need the right key." });
  expect(ran).toEqual([]);
});

test("words reach the handler parsed, with the path and stdin", async () => {
  expect(await parsed("pub", "--as", "a", "w", "--json", "--as=b")).toEqual({ path: ["pub"], args: ["w"], flags: { "--as": ["a", "b"], "--json": true }, stdin: null });
  expect(JSON.parse(await dispatch(db, "u", ["pub"], LOCAL_CONTEXT, "piped", undefined, TREE) as string).stdin).toBe("piped");
});

test("nested subcommands route by the next word", async () => {
  expect(await parsed("group", "one", "george")).toMatchObject({ path: ["group", "one"], args: ["george"] });
  expect(await parsed("group", "two")).toMatchObject({ path: ["group", "two"], args: [] });
  expect(await parsed("group", "deep", "leaf")).toMatchObject({ path: ["group", "deep", "leaf"] });
});

test("a group with no handler, given no word or an unknown one, gets its usage, the subcommands this key can see, and its hint", async () => {
  const GROUP = "Usage: group <command>\nCommands:\n  one   s\n  two   s\n  deep  s\nTry: group one <name>";
  expect(await go("group")).toEqual({ denied: GROUP });
  expect(await go("group", "three")).toEqual({ denied: GROUP });
  expect(await go("group", "deep")).toEqual({ denied: "Usage: group deep <command>\nCommands:\n  leaf  s" });
  expect(await go("group", "hush")).toEqual({ denied: GROUP });   // not visible: not a subcommand, and not listed
  expect(await go("veiled")).toEqual({ denied: "Usage: veiled" });   // nothing it may run: no list
});

test("the subcommand is the first word that is not a flag, as Tab reads it; flags before it are read against it", async () => {
  expect(await parsed("both", "--as", "x", "sub")).toEqual({ path: ["both", "sub"], args: [], flags: { "--as": ["x"] }, stdin: null });
  expect(await parsed("both", "--as=x", "sub", "fish", "--as", "y")).toEqual({ path: ["both", "sub"], args: ["fish"], flags: { "--as": ["x", "y"] }, stdin: null });
  expect(await parsed("both", "--as", "sub")).toEqual({ path: ["both"], args: [], flags: { "--as": ["sub"] }, stdin: null });   // the flag's value, not a subcommand
  expect(await parsed("both", "--", "sub")).toEqual({ path: ["both"], args: ["sub"], flags: {}, stdin: null });                    // after --, a word is only a word
  expect(await go("group", "--x", "two")).toEqual({ denied: "Unknown flag: --x\nUsage: group two" });   // a flag the subcommand does not have is its refusal
});

test("a command with its own handler and subcommands: the subcommand when named, its own handler otherwise", async () => {
  expect(await parsed("both", "sub", "fish")).toMatchObject({ path: ["both", "sub"], args: ["fish"] });
  expect(await parsed("both", "fish")).toMatchObject({ path: ["both"], args: ["fish"] });
  expect(await parsed("both")).toMatchObject({ path: ["both"], args: [] });
  expect(await go("both", "fish", "sub")).toEqual({ denied: "Unexpected: sub\nUsage: both [shell] [--as <a>]" });
});

test("a command with its own handler, given the name of a subcommand the key cannot see: an extra word, nothing more", async () => {
  ran.length = 0;
  expect(await go("solo", "shh")).toEqual({ denied: "Unexpected: shh\nUsage: solo [command]" });
  expect(await go("solo", "nosuch")).toEqual({ denied: "Unexpected: nosuch\nUsage: solo [command]" });   // the same answer as a name that is not there
  expect(ran).toEqual([]);
});

test("words that do not fit are the usage refusal of the command reached", async () => {
  ran.length = 0;
  expect(await go("group", "one")).toEqual({ denied: "Usage: group one <name>" });
  expect(await go("group", "one", "g", "--x")).toEqual({ denied: "Unknown flag: --x\nUsage: group one <name>" });
  expect(await go("pub", "--as")).toEqual({ denied: "--as needs a value\nUsage: pub [word] [--json] [--as <a>]" });
  expect(ran).toEqual([]);
});

test("a command another program answers is not run here", async () => {
  ran.length = 0;
  expect(await go("elsewhere")).toEqual({ denied: `Unknown command: elsewhere\n${AVAILABLE}` });   // nothing in this binary answers it
  expect(await go("away", "x")).toEqual({ denied: "away is answered by another program." });         // unless it says who does
  expect(ran).toEqual([]);
});

test("usage text is built from what the key can see: no command marker for subcommands it cannot", async () => {
  ran.length = 0;
  expect(await go("veiled")).toEqual({ denied: "Usage: veiled" });
  expect(await go("veiled", "inner")).toEqual({ denied: "Usage: veiled" });
  expect(await go("veiledrun", "inner")).toEqual({ denied: "Unexpected: inner\nUsage: veiledrun" });
  expect(ran).toEqual([]);
  expect(await parsed("veiledrun")).toMatchObject({ path: ["veiledrun"] });
});

test("through the command line: a moved command refuses a flag it does not have", async () => {
  const { runCli } = await import("../cli");
  expect(await runCli(db, "u", ["list", "--bogus"])).toEqual({ denied: "Unknown flag: --bogus\nUsage: list [--json]" });
  expect(await runCli(db, "u", ["whatsnew", "--all=1"])).toEqual({ denied: "--all takes no value\nUsage: whatsnew [--all]" });
  expect(await runCli(db, "u", ["list", "x"])).toEqual({ denied: "Unexpected: x\nUsage: list [--json]" });
});
