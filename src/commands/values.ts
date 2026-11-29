import type { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { encodePostId } from "../agent/ids";
import { editionValueLookups } from "../edition/commands";
import type { Candidate, ValueLookup } from "./registry";

// The live values a Tab press can ask the server for: feeds, posts, categories.

export const MAX_CANDIDATES = 200;

/** Strip control characters (tabs, newlines, ESC and the rest of C0/C1); collapse runs of spaces. */
export function clean(text: string): string {
  return text.replace(/[\u0000-\u001f\u007f-\u009f]/g, "").replace(/ {2,}/g, " ").trim();
}

/** A value the server's argument splitter reads back as one word: bare when it has no space, quote or backslash; otherwise wrapped in double quotes with `"` and `\` backslash-escaped. */
export function quoteForServer(value: string): string {
  if (value !== "" && !/[\s"'\\]/.test(value)) return value;
  return `"${value.replace(/[\\"]/g, "\\$&")}"`;
}

export const matches = (partial: string, ...fields: string[]) => {
  const p = partial.toLowerCase();
  return fields.some(f => f.toLowerCase().includes(p));
};

export function finish(rows: Candidate[], quote = false): Candidate[] {
  const out: Candidate[] = [];
  for (const r of rows) {
    if (out.length >= MAX_CANDIDATES) break;
    const cleaned = clean(r.value);
    if (cleaned === "") continue;
    const value = quote ? quoteForServer(cleaned) : cleaned;
    const description = r.description === undefined ? undefined : clean(r.description);
    out.push(description ? { value, description } : { value });
  }
  return out;
}

const feedUrls: ValueLookup = (db, userId, _ctx, partial) => {
  const rows = db.query(
    "SELECT f.url AS url, f.title AS title FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ? ORDER BY f.title COLLATE NOCASE, f.url"
  ).all(userId) as { url: string; title: string }[];
  return finish(rows.filter(r => matches(partial, r.url, r.title ?? "")).map(r => ({ value: r.url, description: r.title ?? "" })), true);
};

const postIds: ValueLookup = (db, userId, _ctx, partial) => {
  const rows: Candidate[] = [];
  for (const p of q.getUserPostList(db, userId, { filter: "unread" })) {
    const id = encodePostId(db, userId, p.id);
    if (!matches(partial, id, p.title ?? "")) continue;
    rows.push({ value: id, description: p.title ?? "" });
    if (rows.length >= MAX_CANDIDATES) break;
  }
  return finish(rows);
};

const categories: ValueLookup = (db, userId, _ctx, partial) => {
  const names = q.getUserCategories(db, userId).filter(c => c !== "uncategorized").map(clean).filter(c => c !== "" && matches(partial, c));
  return finish(names.map(value => ({ value })), true);
};

export const CORE_LOOKUPS: Record<string, ValueLookup> = { feedUrls, postIds, categories };

export function valueLookups(): Record<string, ValueLookup> {
  return { ...CORE_LOOKUPS, ...editionValueLookups() };
}
