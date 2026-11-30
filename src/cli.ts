import { Database } from "bun:sqlite";
import { LOCAL_CONTEXT } from "./edition/context";
import { beforeCommand, type Denied } from "./edition/commands";
import { dispatch } from "./commands/dispatch";
import { runComplete } from "./commands/run-complete";
import type { CliContext } from "./commands/handlers/subscriptions";

// The flags ahead of a command, and the two small checks the entry point makes
// before it knows it needs any of this file, live in cli-flags.ts so a Tab
// press (commands/run-complete.ts) never loads the rest.
export { splitGlobalFlags, isDenied, crosspointFileArg, type GlobalFlags } from "./cli-flags";
export type { Denied, CliContext };

export async function runCli(db: Database, userId: string, args: string[], stdin?: string, stdinBytes?: Uint8Array, ctx: CliContext = LOCAL_CONTEXT): Promise<string | Uint8Array | Denied> {
  // Who may run a command at all, and anything that must happen first, is the edition's (edition/commands.ts).
  // Hidden: the shell completions ask here for what only the server knows (commands/run-complete.ts).
  if (args[0] === "__complete") return runComplete(db, userId, args, ctx, stdin);

  const early = await beforeCommand(db, userId, args, ctx, stdin, as => dispatch(db, as, args, ctx));
  if (early !== undefined) return early;

  // Every command is found, checked and run through the registry (commands/dispatch.ts).
  return dispatch(db, userId, args, ctx, stdin, stdinBytes);
}
