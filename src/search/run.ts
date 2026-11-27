import { runtime } from "../runtime";
import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import type { PostWithState } from "../types";
import { parseFilter, matchesFilter, postSubject, type FilterClause } from "../screens/post-filter";

// Search, in the same language as the / filter. Plain words and phrases find
// posts (the full-text index for supporters and self-hosters, titles for free
// members); feed:, title:, category:, is: and -word narrow what was found. A
// query of operators alone lists the reader's posts, newest first.

export const SEARCH_LIMIT = 200;

const strip = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");

export function runSearch(db: Database, userId: string, query: string, opts: { fullText: boolean }): PostWithState[] {
  const clauses = parseFilter(query);
  if (clauses.length === 0) return [];
  const isWord = (c: FilterClause) => !c.field && !c.negate;
  const words = clauses.filter(isWord);
  const rest = clauses.filter(c => !isWord(c));

  let candidates: PostWithState[];
  // Operators alone: SQL does the narrowing it can, and the text is loaded only if a bare -word must look in it.
  if (words.length === 0) candidates = q.searchCandidates(db, userId, rest, { content: opts.fullText && rest.some(c => !c.field && c.negate), limit: runtime.searchLimit });
  else if (opts.fullText) candidates = q.searchPosts(db, userId, words.map(c => c.value).join(" "));
  else candidates = q.searchTitles(db, userId, words[0]!.value);

  // What a bare word (or a bare -word) is tested against: everything a
  // supporter's search reaches, or the title and feed name for a free member.
  const haystack = (p: PostWithState) => (opts.fullText ? `${p.title ?? ""} ${p.feedTitle ?? ""} ${strip(p.content ?? "")} ${p.summary ?? ""}` : `${p.title ?? ""} ${p.feedTitle ?? ""}`);
  // The index finds words; a phrase must also appear whole. Free search is by
  // title substring, so every further word must be in the title too.
  const exact = opts.fullText ? words.filter(c => /\s/.test(c.value)) : words.slice(1);
  const out: PostWithState[] = [];
  for (const p of candidates) {
    const text = haystack(p).toLowerCase();
    if (!exact.every(c => (opts.fullText ? text : (p.title ?? "").toLowerCase()).includes(c.value))) continue;
    if (rest.length && !matchesFilter(rest, { ...postSubject(p), text })) continue;
    out.push(p);
    if (out.length >= SEARCH_LIMIT) break;
  }
  return out;
}
