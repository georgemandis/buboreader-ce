import React, { useMemo } from "react";
import { Box, Text } from "ink";
import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { useTheme } from "../theme/context";
import { suggest, type SuggestContext } from "../search/suggest";

// Making the filter language discoverable: a cheat sheet for Search's empty
// pane, a one-line reminder for an empty / filter, and the dim suggestion
// that follows the cursor (search/suggest.ts decides what it says).

export const POST_FIELDS = ["feed", "title", "category", "is"];
export const FEED_FIELDS = ["title", "url", "category"];
export const POSTS_REMINDER = 'feed:  title:  is:unread  -word  "a phrase"   Tab completes';
export const FEEDS_REMINDER = 'title:  url:  category:  -word  "a phrase"   Tab completes';

/** The reader's own feed names and categories, for feed: and category:. */
export function useSuggestContext(db: Database, userId: string, fields: string[], refreshKey: unknown = 0): SuggestContext {
  return useMemo(() => {
    const subs = q.getUserSubscriptions(db, userId);
    const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    return { fields, feeds: uniq(subs.map(s => s.title || "")), categories: uniq(subs.map(s => s.category || "")) };
  }, [db, userId, refreshKey]);
}

/** The dim completion shown right after the cursor; nothing when there is none. */
export function Ghost({ query, ctx }: { query: string; ctx: SuggestContext }) {
  const rest = suggest(query, ctx);
  return rest ? <Text dimColor>{rest}</Text> : null;
}

const ROWS: [string, string][] = [
  ["agents", "posts that mention agents"],
  ['"a phrase"', "the words together, in that order"],
  ["-word", "leave out posts with that word"],
  ["feed:kottke", "only that feed"],
  ["title:rss", "only in the title"],
  ["category:tech", "only that category"],
  ["is:unread", "or is:read, is:starred"],
  ["feed:kottke -apple is:unread", "combined: every part must hold"],
];

export function FilterCheatSheet({ titlesOnly = false }: { titlesOnly?: boolean }) {
  const theme = useTheme();
  const w = Math.max(...ROWS.map(r => r[0].length)) + 2;
  return (
    <Box flexDirection="column" paddingX={1} marginTop={1}>
      {ROWS.map(([ex, what]) => (
        <Text key={ex} wrap="truncate"><Text color={theme.accent}>{ex.padEnd(w)}</Text><Text dimColor>{what}</Text></Text>
      ))}
      <Text> </Text>
      <Text dimColor wrap="truncate">Tab completes a name. The same works after / in Posts and Feeds.</Text>
      {titlesOnly ? <Text dimColor wrap="truncate">Plain words search titles; full text is a supporter feature.</Text> : null}
    </Box>
  );
}
