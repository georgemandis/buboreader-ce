// Bubo Reader CE: what a session knows about where it is running. Nothing:
// every reader on this server is simply a reader. Shared code carries this
// value around and hands it to the functions in this folder; it never looks
// inside.
export interface SessionContext {}

export const LOCAL_CONTEXT: SessionContext = {};

/** Flags the SSH server may pass ahead of a command. CE's server passes none beyond --user-id and --db. */
export interface EditionFlags {}
export const EDITION_BOOLEAN_FLAGS: Record<string, keyof EditionFlags> = {};
export const EDITION_VALUE_FLAGS: Record<string, keyof EditionFlags> = {};
