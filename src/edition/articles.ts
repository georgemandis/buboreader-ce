import { Database } from "bun:sqlite";
import type { SessionContext } from "./context";

// Bubo Reader CE has no full-article fetching (the hosted service does it
// with a fetcher of its own), so the answer is always "unavailable" and
// nothing about it shows.

export interface FullArticle { markdown: string; title: string; source: "plain" | "browser"; fetchedAt: string }
export type FullArticleOutcome = { ok: true; article: FullArticle } | { ok: false; message: string };
export type FullArticleSwitch = "on" | "off" | "supporters" | "unavailable";

export function fullArticleSwitch(_db: Database, _userId: string, _ctx: SessionContext): FullArticleSwitch { return "unavailable"; }
export function setFullArticleSwitch(_db: Database, _userId: string, _on: boolean): void {}
export function storedFullArticle(_db: Database, _itemId: number): FullArticle | null { return null; }
export async function fetchFullArticle(_db: Database, _userId: string, _ctx: SessionContext, _post: { id: number; link: string | null }, _opts: { feedWords: number; force?: boolean }): Promise<FullArticleOutcome> {
  return { ok: false, message: "" };
}
