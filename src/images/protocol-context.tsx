import React, { createContext, useContext } from "react";
import { chooseProtocol, parseProbeReplies, defaultProtocolStore, type ImageProtocol } from "./terminal-caps";

// Which image protocol this terminal speaks is a fact about one connection.
// The single-process TUI keeps one store for the process (terminal-caps.ts);
// a session host gives each reader their own through this context.

export interface TerminalHints { termProgram?: string; kitty?: boolean }
export interface ProtocolStore { get(): ImageProtocol; set(p: ImageProtocol): void; env(): Record<string, string | undefined> }

/** A store for one session, seeded from what the server knows about the client's terminal. */
export function createProtocolStore(hints: TerminalHints): ProtocolStore {
  const env = { TERM_PROGRAM: hints.termProgram, KITTY_WINDOW_ID: hints.kitty ? "1" : undefined };
  let detected: ImageProtocol | null = null;
  return {
    get: () => detected ?? chooseProtocol(parseProbeReplies(""), env),
    set: p => { detected = p; },
    env: () => env,
  };
}

const Ctx = createContext<ProtocolStore>(defaultProtocolStore);
export function ProtocolProvider({ store, children }: { store: ProtocolStore; children: React.ReactNode }) {
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}
export const useProtocolStore = (): ProtocolStore => useContext(Ctx);
