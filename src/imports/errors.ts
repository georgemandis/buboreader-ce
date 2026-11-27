// What can go wrong talking to another reader, in words fit to show the reader.
// Messages never carry the credentials, nor the server's raw reply.

/** The service refused the credentials (or the account cannot use its API). */
export class ImportAuthError extends Error {
  constructor(message: string) { super(message); this.name = "ImportAuthError"; }
}

/** Anything else: unreachable, an unexpected reply, a timeout. */
export class ImportServiceError extends Error {
  constructor(message: string) { super(message); this.name = "ImportServiceError"; }
}
