import { splitGlobalFlags } from "./cli-flags";
import { openDatabase, closeDatabase } from "./db/database";
import { ensureUser } from "./db/queries";
import { LOCAL_CONTEXT } from "./edition/context";
import { runComplete } from "./commands/run-complete";
import { homedir } from "os";
import { join } from "path";

// bubo-complete: the binary the SSH server runs for a Tab press (the hidden
// __complete). It takes the same flags and words as `bubo` and answers the
// same thing; it exists because starting a process is nearly all a lookup
// costs, and this one loads a fraction of the code. Without it the server falls
// back to `bubo`, which answers identically (tui.tsx).
//
// Candidates on stdout, nothing else, exit 0: never a refusal or an error.

const flags = splitGlobalFlags(Bun.argv.slice(2));
let out = "";
if (flags.positionals[0] === "__complete") {
  try {
    const db = openDatabase(flags.db ?? join(homedir(), ".bubo", "bubo.db"));
    const userId = flags.userId ?? "local";
    ensureUser(db, userId);
    out = await runComplete(db, userId, flags.positionals, LOCAL_CONTEXT);
    closeDatabase(db);
  } catch {}
}
if (out) process.stdout.write(out + "\n");
process.exit(0);
