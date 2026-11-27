import React from "react";
import { Database } from "bun:sqlite";
import type { UntitledMode } from "../render/untitled";
import type { SessionContext } from "./context";

// Bubo Reader CE adds nothing around the reader: no way in to ask for (the
// server's authorized_keys decides who connects), no extra screens, Home
// entries or help sections, and no work that follows a session about.

export interface ScreenProps { db: Database; userId: string; ctx: SessionContext; onBack: () => void }
export const extraScreens: Record<string, (p: ScreenProps) => React.ReactElement> = {};

export interface HomeEntry { key: string; label: string; screen: string; after: string }
export function homeEntries(_db: Database, _userId: string, _ctx: SessionContext): HomeEntry[] { return []; }
export function homeNews(_db: Database, _userId: string, _ctx: SessionContext, _untitled: UntitledMode): string[] { return []; }

export interface HelpExtras { slots: Record<string, string>; sections: string }
export function helpExtras(_ctx: SessionContext): HelpExtras { return { slots: {}, sections: "" }; }

/** Never shown: every reader here is already in. */
export function EntryGate(_props: { db: Database; userId: string; ctx: SessionContext; pollMs?: number; onJoined: (accountId?: string) => void; onQuit: () => void }) {
  return null;
}

export function joinedContext(ctx: SessionContext): SessionContext { return ctx; }
export function useSessionEffects(_db: Database, _userId: string, _ctx: SessionContext): void {}
