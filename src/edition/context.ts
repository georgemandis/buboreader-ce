// Bubo Reader CE: what a session knows about where it is running. Nothing:
// every reader on this server is simply a reader. Shared code carries this
// value around and hands it to the functions in this folder; it never looks
// inside.
export interface SessionContext {
  /** Typed on the reader's own machine, not passed on by the SSH server (set by onOwnMachine only). */
  ownMachine?: boolean;
}

export const LOCAL_CONTEXT: SessionContext = {};

/**
 * `ctx` for a command typed on the reader's own machine, not passed on by the
 * SSH server. Only an entry point started without the server's flags sets it;
 * anything else is taken to have come over SSH (edition/limits.ts fromHere).
 */
export const onOwnMachine = (ctx: SessionContext): SessionContext => ({ ...ctx, ownMachine: true });

/** Started by the SSH server: it always passes --user-id. Unsure counts as yes. */
export const startedBySshServer = (flags: { userId?: string }): boolean => flags.userId !== undefined;

/** Flags the SSH server may pass ahead of a command. CE's server passes none beyond --user-id and --db. */
export interface EditionFlags {}
export const EDITION_BOOLEAN_FLAGS: Record<string, keyof EditionFlags> = {};
export const EDITION_VALUE_FLAGS: Record<string, keyof EditionFlags> = {};
