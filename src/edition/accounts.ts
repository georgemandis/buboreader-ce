import { Database } from "bun:sqlite";
import type { SessionContext } from "./context";

// Bubo Reader CE has no accounts beyond its keys: nothing to keep current.

export type MergeChoice = "merge" | "keep-account" | "keep-key";
export type AccountNews =
  | { kind: "none" }
  | { kind: "notice"; notice: string }
  | { kind: "moved"; accountId: string; notice: string }
  | { kind: "choose"; into: string };

export const ACCOUNT_SYNC_MS = 15 * 60_000;

export async function accountSync(_db: Database, _userId: string, _ctx: SessionContext, _opts: object = {}): Promise<AccountNews> { return { kind: "none" }; }
export function answerMerge(_db: Database, userId: string, _ctx: SessionContext, _into: string, _choice: MergeChoice): { accountId: string } { return { accountId: userId }; }

/** Never shown here: accountSync never answers "choose". */
export function MergeQuestion(_props: { onAnswer: (choice: MergeChoice) => void; onLater: () => void }): null { return null; }
