// What a command that threw exits with. The SSH server logs status 1 as a
// refusal (the reader's mistake) and anything else as an error, so the two
// must not share a status.
//
// A handler says "you asked for something that cannot be done" by throwing a
// plain `new Error("…")`; a few errors made for the reader to read carry
// `readerMistake = true` instead (NotPublicError, AuthenticatedFeedError, the
// import errors). Anything else thrown (a TypeError, a SQLite error, a value
// that is not an Error at all) is a fault in Bubo: the same line, status 2.

export function commandFailure(err: unknown): { line: string; code: 1 | 2 } {
  const message = err instanceof Error ? err.message : String(err);
  // A SQLite error is a plain Error named "SQLiteError" on some versions of Bun, hence the name too.
  const mistake = err instanceof Error && ((err.constructor === Error && err.name === "Error") || (err as { readerMistake?: unknown }).readerMistake === true);
  return { line: `Error: ${message}\n`, code: mistake ? 1 : 2 };
}
