import "./signals-early";
import { homedir } from "os";
import { dirname, join } from "path";
// Only what every start needs is imported here. The commands (./cli), the
// full-screen reader (ink, ./app) and a Tab press's small path
// (./commands/run-complete) are each loaded where they are used, so a command
// never pays for the reader and a Tab press pays for neither.
import { splitGlobalFlags, crosspointFileArg, isDenied } from "./cli-flags";
import { openDatabase, closeDatabase } from "./db/database";
import { ensureUser, touchSession, readAndStampTuiSession, readAndStampVersion, takeResumePost, getUserPost } from "./db/queries";
import { MOUSE_OFF } from "./input/mouse";
import { exitLines, updateNotice, startupNotice } from "./drain";
import { renderOptions } from "./render-options";
import { installCrashGuard } from "./crash";
import { commandFailure } from "./command-exit";
import { remoteCommand } from "./edition/identity";
import { LOCAL_CONTEXT, onOwnMachine, startedBySshServer } from "./edition/context";
import { VERSION } from "./version";

// Bubo Reader CE's entry point. On its own, `bubo` is a reader on this
// machine. Started by the SSH server, `bubo --user-id <fingerprint> --db
// <path> -- [command…]` is one reader's session: a command when there are
// arguments after `--`, the full-screen reader when there are none.

const flags = splitGlobalFlags(Bun.argv.slice(2));
const { db: dbFlag, userId: userIdFlag, positionals } = flags;
const dbPath = dbFlag ?? join(homedir(), ".bubo", "bubo.db");
const userId = userIdFlag ?? "local";
const ctx = LOCAL_CONTEXT;

const db = openDatabase(dbPath);
ensureUser(db, userId);

// A Tab press (the hidden __complete): candidates on stdout, nothing else, exit 0.
if (positionals[0] === "__complete") {
  const { runComplete } = await import("./commands/run-complete");
  const out = await runComplete(db, userId, positionals, ctx);
  if (out) process.stdout.write(out + "\n");
  closeDatabase(db);
  process.exit(0);
}

// Command mode: arguments after the flags.
if (positionals.length > 0) {
  const { runCli } = await import("./cli");
  let stdin: string | undefined;
  let stdinBytes: Uint8Array | undefined;
  // `import <url>` fetches its OPML; only a bare `import` reads it from stdin.
  if (positionals[0] === "import" && positionals.length === 1) stdin = await Bun.stdin.text();
  else if (positionals[0] === "crosspoint" && crosspointFileArg(positionals.slice(1)) === undefined) stdinBytes = new Uint8Array(await Bun.stdin.arrayBuffer());
  try {
    // A command typed here, not passed on by the SSH server: a file it names is the reader's.
    const output = await runCli(db, userId, positionals, stdin, stdinBytes, startedBySshServer(flags) ? ctx : onOwnMachine(ctx));
    if (isDenied(output)) { process.stderr.write(output.denied + "\n"); closeDatabase(db); process.exit(1); }
    if (output instanceof Uint8Array) process.stdout.write(output);
    else if (output) { process.stdout.write(output); if (!output.endsWith("\n")) process.stdout.write("\n"); }
    closeDatabase(db);
    process.exit(0);
  } catch (err: unknown) {
    // The reader's mistake exits 1, anything unexpected 2: the server logs them differently (command-exit.ts).
    const { line, code } = commandFailure(err);
    process.stderr.write(line);
    closeDatabase(db);
    process.exit(code);
  }
}

// The full-screen reader. Once per session: count the visit, note the previous
// one (Home's "since your last visit"), and the post to come back to after the
// server restarted.
touchSession(db, userId);
const lastTuiAt = readAndStampTuiSession(db, userId);
const previousVersion = readAndStampVersion(db, userId, VERSION);
const taken = takeResumePost(db, userId);
const resumePostId = taken !== null && getUserPost(db, userId, taken) !== null ? taken : null;
const notice = startupNotice(null, previousVersion !== null && previousVersion !== VERSION ? updateNotice(VERSION, resumePostId !== null) : null);

const [{ App }, { render }] = await Promise.all([import("./app"), import("ink")]);
// Clear screen and move cursor to top before rendering. Line wrap off (DECAWM): a line wider than the terminal is cut
// at the edge, never wrapped onto a row of its own. Ink counts the rows it drew; a wrapped line adds one it does not
// know of, so the frame scrolls, the header goes off the top and old lines stay behind. That happens for one frame
// after the window narrows (the old frame is laid out again at the new width before the app redraws at it) and on
// terminals that draw an emoji wider than string-width says. Found by Bombadil (bombadil/README.md).
process.stdout.write("\x1b[2J\x1b[H\x1b[?7l");

// A restart of the server ends the session through the App; the two lines go
// to the normal screen after the alternate one is left.
let drained: string | null = null;
// An error nobody caught leaves the alternate screen, says one line and exits;
// the reader is never left reading a stack trace (see crash.ts).
let crashUnmount: (() => void) | undefined;
installCrashGuard({ host: userIdFlag ? remoteCommand().replace(/^ssh\s+/, "") : null, unmount: () => crashUnmount?.() });
const instance = render(<App db={db} userId={userId} ctx={ctx} notice={notice} lastTuiAt={lastTuiAt} dataDir={dirname(dbPath)} resumePostId={resumePostId} onDrainExit={v => { drained = v; }} />, renderOptions(process.stdout));
crashUnmount = () => instance.unmount();
instance.waitUntilExit().then(() => {
  process.stdout.write(MOUSE_OFF);
  process.stdout.write("\x1b[?1049l");
  process.stdout.write("\x1b[?7h");   // line wrap back on
  process.stdout.write("\x1b[?25h");
  if (drained !== null) process.stdout.write(exitLines(drained).join("\n") + "\n");
  closeDatabase(db);
});
