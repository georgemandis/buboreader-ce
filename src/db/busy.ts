// A database that another connection holds the write lock on for longer than
// this process may wait (an import, another person's write). That is "not
// now", not an error of ours: the person is told to try again, and nothing is
// logged as a crash.

export const BUSY_LINE = "Bubo is busy for a moment. Try again.";

/** SQLITE_BUSY in any of its forms ("database is locked"). */
export function isBusyError(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code;
  return (typeof code === "string" && code.startsWith("SQLITE_BUSY")) || /database is locked/.test(String((err as Error | null)?.message ?? ""));
}
