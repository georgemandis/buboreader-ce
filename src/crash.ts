import { SERVICE } from "./edition/identity";
// The last line of defense: an error nobody caught must not leave the reader
// staring at a stack trace in a half-restored terminal. The TUI installs
// these handlers before rendering; they leave the alternate screen, show the
// cursor, say one line, and exit non-zero.

export function crashLines(err: unknown, host: string | null): string[] {
  const message = err instanceof Error ? err.message : String(err);
  const code = (err as { code?: string })?.code;
  return [
    `Bubo hit an error and had to close: ${message}${code ? ` (${code})` : ""}.`,
    host ? `Reconnect: ssh ${host}` : "Start it again to continue.",
  ];
}

export function installCrashGuard(opts: { host: string | null; unmount?: () => void; write?: (s: string) => void; exit?: (code: number) => void; log?: (s: string) => void }): () => void {
  const write = opts.write ?? ((s: string) => process.stdout.write(s));
  const exit = opts.exit ?? ((c: number) => process.exit(c));
  const log = opts.log ?? ((s: string) => process.stderr.write(s));
  let done = false;
  const handle = (err: unknown) => {
    if (done) return;
    done = true;
    try { opts.unmount?.(); } catch {}
    write("\x1b[?1049l\x1b[?7h\x1b[?25h");   // leave the alternate screen, line wrap back on, show the cursor
    write(crashLines(err, opts.host).join("\n") + "\n");
    log(`crash: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`);
    exit(1);
  };
  process.on("uncaughtException", handle);
  process.on("unhandledRejection", handle);
  return () => { process.removeListener("uncaughtException", handle); process.removeListener("unhandledRejection", handle); };
}

/** What a reader in a session host sees when their session, or their whole host, is lost to an error. */
export function hostCrashLine(contact: string | null | undefined, incident: string): string {
  return `Bubo hit an error and closed this session. Sorry. If you can, tell ${(contact ?? "").trim() || SERVICE.operator}: incident ${incident}.`;
}

/** Five lowercase base32 characters: short enough to read out, enough to find one log line. */
export function incidentId(random: () => number = Math.random): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  let out = "";
  for (let i = 0; i < 5; i++) out += alphabet[Math.floor(random() * 32)];
  return out;
}
