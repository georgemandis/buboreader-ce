import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import type { SessionContext } from "./context";
import type { Command, ValueLookup } from "../commands/registry";

// Bubo Reader CE adds no commands. Every key the server lets in is a reader.

export interface Denied { denied: string }
export type CliOutput = string | Uint8Array | Denied;
export type CommandContext = SessionContext & { fetchImpl?: typeof fetch; linkDelayMs?: number };

export async function beforeCommand(db: Database, userId: string, _args: string[], _ctx: CommandContext, _stdin?: string, _runAs?: (userId: string) => Promise<CliOutput>): Promise<CliOutput | undefined> {
  q.ensureUser(db, userId);
  return undefined;
}

export function editionCommands(): Command[] { return []; }

export function editionValueLookups(): Record<string, ValueLookup> { return {}; }

export function afterUpdate(_db: Database, _userId: string, _ctx: SessionContext): void {}
