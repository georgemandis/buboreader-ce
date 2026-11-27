import type { PostWithState } from "../types";

// Quick-filter language, in the Gmail/GitHub-search tradition:
//   agents            term must appear (case-insensitive substring)
//   -agents           term must NOT appear
//   "star wars"       phrase, matched whole (spaces included); -"…" to exclude
//   feed:kottke       restrict a term to one field (title:, feed:, url:, …)
//   is:unread         flags: is:read / is:unread / is:starred (posts only)
// Terms are ANDed. Matching is deliberately substring, never fuzzy/subsequence:
// "iphone" must not match "Impressionist … Painted … Mind".

export interface FilterClause {
  negate: boolean;
  field: string | null;
  value: string; // lower-cased
}

const FIELD_RE = /^([a-z]{1,16}):(.*)$/i;

export function parseFilter(query: string): FilterClause[] {
  const clauses: FilterClause[] = [];
  const s = query;
  let i = 0;
  const n = s.length;
  while (i < n) {
    while (i < n && /\s/.test(s[i]!)) i++;
    if (i >= n) break;
    let negate = false;
    if (s[i] === "-") { negate = true; i++; }
    let field: string | null = null;
    let value = "";
    // field: prefix (letters only, so "https://…" is not a field)
    const rest = s.slice(i);
    const m = /^([a-z]{1,16}):/i.exec(rest);
    if (m && !/^[a-z]+:\/\//i.test(rest)) { field = m[1]!.toLowerCase(); i += m[0].length; }
    if (s[i] === '"') {
      i++;
      const end = s.indexOf('"', i);
      value = end === -1 ? s.slice(i) : s.slice(i, end);
      i = end === -1 ? n : end + 1;
    } else {
      const start = i;
      while (i < n && !/\s/.test(s[i]!)) i++;
      value = s.slice(start, i);
    }
    value = value.trim().toLowerCase();
    if (!value) continue; // lone "-" or empty quotes
    clauses.push({ negate, field, value });
  }
  return clauses;
}

export interface FilterSubject {
  text: string;                          // default haystack when no field given
  fields?: Record<string, string>;       // field name → value
  flags?: Record<string, boolean>;       // for is:<flag>
}

const FIELD_ALIASES: Record<string, string> = { cat: "category", site: "url", from: "feed" };

function clauseMatches(c: FilterClause, subject: FilterSubject): boolean {
  if (c.field === "is") {
    const flags = subject.flags ?? {};
    if (c.value in flags) return flags[c.value]!;
    return false;
  }
  if (c.field) {
    const name = FIELD_ALIASES[c.field] ?? c.field;
    const fieldValue = subject.fields?.[name];
    if (fieldValue === undefined) {
      // Unknown field: treat "field:value" as literal text.
      return subject.text.toLowerCase().includes(`${c.field}:${c.value}`);
    }
    return fieldValue.toLowerCase().includes(c.value);
  }
  return subject.text.toLowerCase().includes(c.value);
}

export function matchesFilter(clauses: FilterClause[], subject: FilterSubject): boolean {
  for (const c of clauses) {
    const hit = clauseMatches(c, subject);
    if (c.negate ? hit : !hit) return false;
  }
  return true;
}

// Single-haystack convenience (no fields).
export function matchesQuery(query: string, text: string): boolean {
  return matchesFilter(parseFilter(query), { text });
}

export function postSubject(p: PostWithState): FilterSubject {
  const title = p.title || "";
  const feed = p.feedTitle || "";
  return {
    text: `${title} ${feed}`,
    fields: { title, feed, category: (p as { category?: string }).category ?? "" },
    flags: { read: !!p.read, unread: !p.read, starred: !!p.starred },
  };
}

// Narrow a post list, preserving order. Unfielded terms may match across the
// title and feed title ("duo daring").
export function filterPosts<T extends PostWithState>(posts: T[], query: string): T[] {
  if (!query.trim()) return posts;
  const clauses = parseFilter(query);
  if (clauses.length === 0) return posts;
  return posts.filter(p => matchesFilter(clauses, postSubject(p)));
}

const stripTags = (html: string) => html.replace(/<[^>]*>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");

/**
 * A saved item applied to a list already in hand (published feeds): a filter
 * looks at the title and the feed name, a search at the post's text as well.
 */
export function matchSaved<T extends PostWithState>(posts: T[], query: string, kind: "filter" | "search"): T[] {
  if (kind !== "search") return filterPosts(posts, query);
  const clauses = parseFilter(query);
  if (clauses.length === 0) return posts;
  return posts.filter(p => matchesFilter(clauses, { ...postSubject(p), text: `${p.title ?? ""} ${p.feedTitle ?? ""} ${stripTags(p.content ?? "")} ${p.summary ?? ""}` }));
}
