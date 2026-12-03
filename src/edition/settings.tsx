import React from "react";
import { Database } from "bun:sqlite";
import type { Hint } from "../components/chrome";
import type { SessionContext } from "./context";

// Bubo Reader CE adds nothing to Settings: no rows, no views, and everyone
// designs their own owl.

export interface SettingsRow { key: string; label: string; hint: string; after: string; title?: string; section?: string }
export function settingsRows(_db: Database, _userId: string, _ctx: SessionContext): SettingsRow[] { return []; }
export function activateSetting(_key: string, _db: Database, _userId: string, _ctx: SessionContext): boolean { return false; }

export interface SettingsViewProps { db: Database; userId: string; ctx: SessionContext; onBack: (said?: string) => void; env?: Record<string, string | undefined> }
export const settingsViews: Record<string, (p: SettingsViewProps) => React.ReactElement> = {};

export function ownOwlAllowed(_db: Database, _userId: string, _ctx: SessionContext): boolean { return true; }

export function accountNotes(_ctx: SessionContext): { nameHint: string; nameField: string } {
  return { nameHint: "Shown in exports.", nameField: "Shown in exports. Any name you like; an empty name clears it." };
}

export function statsNotes(_db: Database, _userId: string, _ctx: SessionContext): string[] { return []; }

export function aboutLines(_ctx: SessionContext): string[] {
  return ["Community Edition, MIT license: github.com/georgemandis/buboreader-ce"];
}

export function savedSummary(_db: Database, _userId: string, _ctx: SessionContext): string { return ""; }

export interface SavedSharing {
  hint: Hint | null;
  suffix: (savedId: number | null) => string;
  deleteWarning: (savedId: number) => string;
  beforeDelete: (savedId: number) => void;
  open: (row: { savedId: number | null; name: string; query: string }, done: () => void, changed: () => void) => { panel: React.ReactElement } | { notice: string };
}

const NO_SHARING: SavedSharing = { hint: null, suffix: () => "", deleteWarning: () => "", beforeDelete: () => {}, open: () => ({ notice: "" }) };
export function useSavedSharing(_db: Database, _userId: string, _ctx: SessionContext, _tick: unknown): SavedSharing { return NO_SHARING; }
