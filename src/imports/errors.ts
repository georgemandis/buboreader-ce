// What can go wrong talking to another reader, in words fit to show the reader.
// Messages never carry the credentials, nor the server's raw reply.

/** The service refused the credentials (or the account cannot use its API). */
export class ImportAuthError extends Error {
  readonly readerMistake = true;   // words for the reader, not a fault (command-exit.ts)
  constructor(message: string) { super(message); this.name = "ImportAuthError"; }
}

/** Anything else: unreachable, an unexpected reply, a timeout. */
export class ImportServiceError extends Error {
  readonly readerMistake = true;
  constructor(message: string) { super(message); this.name = "ImportServiceError"; }
}
