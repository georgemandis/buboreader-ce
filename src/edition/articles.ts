import { Database } from "bun:sqlite";
import type { SessionContext } from "./context";

// Bubo Reader CE has no full-article fetching (the hosted service does it
// with a fetcher of its own), so the answer is always "unavailable" and
// nothing about it shows.

export interface FullArticle { markdown: string; title: string; source: "plain" | "browser"; fetchedAt: string; kind: "post" | "linked"; url: string }
export type FullArticleOutcome = { ok: true; article: FullArticle } | { ok: false; message: string; nothingMore?: true };
export type LinkPostsMode = "ask" | "fetch" | "leave";
export type FullArticleSwitch = "on" | "off" | "supporters" | "unavailable";

export function fullArticleSwitch(_db: Database, _userId: string, _ctx: SessionContext): FullArticleSwitch { return "unavailable"; }
export function setFullArticleSwitch(_db: Database, _userId: string, _on: boolean): void {}
export function linkPostsMode(_db: Database, _userId: string, _ctx: SessionContext): LinkPostsMode { return "leave"; }
export function cycleLinkPosts(_db: Database, _userId: string): void {}
export function storedFullArticle(_db: Database, _itemId: number): FullArticle | null { return null; }
export async function fetchFullArticle(_db: Database, _userId: string, _ctx: SessionContext, _post: { id: number; link: string | null }, _opts: { feedWords: number; feedStart?: string; force?: boolean; linkedUrl?: string }): Promise<FullArticleOutcome> {
  return { ok: false, message: "" };
}
