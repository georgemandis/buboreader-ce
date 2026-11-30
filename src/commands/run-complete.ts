import type { Database } from "bun:sqlite";
import type { SessionContext } from "../edition/context";
import { beforeCommand } from "../edition/commands";
import { complete } from "./complete";

/**
 * `__complete <words…>` as the command line answers it: candidates only, never
 * a refusal, a usage line or an error. `args` starts with "__complete". The
 * edition's gate runs first, as for every command; a key it turns away gets "".
 * This file and what it imports are all a Tab press loads (see tui.tsx).
 */
export async function runComplete(db: Database, userId: string, args: string[], ctx: SessionContext, stdin?: string): Promise<string> {
  try {
    if (await beforeCommand(db, userId, args, ctx, stdin) !== undefined) return "";
    return complete(db, userId, ctx, args.slice(1));
  } catch { return ""; }
}
