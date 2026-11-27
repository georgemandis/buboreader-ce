// Soft completion for the filter language (see screens/post-filter.ts). One
// suggestion at a time, for the word being typed, shown dim after the cursor
// and accepted with Tab. It only ever appends, so typing on ignores it.

export interface SuggestContext {
  /** Field names this screen understands, e.g. feed, title, category, is. */
  fields: string[];
  /** The reader's own feed titles and categories, to complete feed: and category:. */
  feeds?: string[];
  categories?: string[];
}

export const FLAGS = ["unread", "read", "starred"];
const ALIASES: Record<string, string> = { from: "feed", cat: "category", site: "url" };

/** The text to append to `query` to finish the word in hand, or null. */
export function suggest(query: string, ctx: SuggestContext): string | null {
  if (!query || /\s$/.test(query)) return null;
  if ((query.match(/"/g) ?? []).length % 2 === 1) return null;   // inside a quoted phrase
  let token = query.slice(query.search(/\S+$/));
  if (token.startsWith("-")) token = token.slice(1);
  const colon = token.indexOf(":");
  if (colon === -1) {
    // A field name: two letters at least, and it must be one this screen has.
    const t = token.toLowerCase();
    if (t.length < 2 || !/^[a-z]+$/.test(t)) return null;
    const field = ctx.fields.find(f => f.startsWith(t));
    return field ? `${field.slice(t.length)}:` : null;
  }
  const raw = token.slice(0, colon).toLowerCase();
  const field = ALIASES[raw] ?? raw;
  const partial = token.slice(colon + 1).toLowerCase();
  if (partial.startsWith('"')) return null;
  if (!ctx.fields.includes(field) && !ctx.fields.includes(raw)) return null;
  let values: string[];
  if (field === "is") values = FLAGS;
  else if (field === "feed") values = ctx.feeds ?? [];
  else if (field === "category") values = ctx.categories ?? [];
  else return null;
  // Own names need a letter to go on; the three states are worth offering at once.
  if (!partial && field !== "is") return null;
  for (const v of values) {
    // Matching is by substring, so the first word of a name is enough and needs no quotes.
    const word = v.trim().toLowerCase().split(/\s+/)[0] ?? "";
    if (word.length > partial.length && word.startsWith(partial)) return word.slice(partial.length);
  }
  return null;
}

/** `query` with the suggestion applied, or unchanged when there is none. */
export function complete(query: string, ctx: SuggestContext): string {
  return query + (suggest(query, ctx) ?? "");
}
