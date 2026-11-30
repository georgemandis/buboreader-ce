import { allCommands, type Command, type Handler } from "./registry";
import { CORE_HANDLERS } from "./core-handlers";
import { editionHandlers } from "../edition/command-handlers";

// The command tree with what each command runs attached. The tree itself
// (registry.ts) is words only, so a Tab press never loads a handler; this file
// is the dispatcher's and help's alone.

/** `tree` with `handlers[path]` attached as each command's `run`, by its path ("keys remove"). */
export function withHandlers(tree: Command[], handlers: Record<string, Handler>, path: string[] = []): Command[] {
  return tree.map(c => {
    const here = [...path, c.name];
    const run = handlers[here.join(" ")] as Handler | undefined;
    return {
      ...c,
      ...(run ? { run } : {}),
      ...(c.subcommands ? { subcommands: withHandlers(c.subcommands, handlers, here) } : {}),
    };
  });
}

let cached: Command[] | undefined;

/** Every command, hidden included, each with its handler. */
export function runnableCommands(): Command[] {
  return cached ??= withHandlers(allCommands(), { ...CORE_HANDLERS, ...editionHandlers() });
}
