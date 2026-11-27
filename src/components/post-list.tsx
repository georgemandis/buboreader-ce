import React, { memo, useRef } from "react";
import { Box, Text, type DOMElement } from "ink";
import { useClickable } from "../input/mouse-context";
import { useTheme } from "../theme/context";
import { postTitle, useUntitledMode } from "../render/untitled";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { relativeAge } from "../render/dates";
import type { PostWithState } from "../types";

interface PostListProps {
  posts: PostWithState[];
  selectedIndex: number;
  width?: number;
  height?: number;
  scrollOffset?: number;
  emptyMessage?: string;
  onRowClick?: (index: number) => void;
  onWheel?: (dir: 1 | -1) => void;
  /** Appended to the "↓ N more" row (Home: " in Posts"). */
  moreBelowSuffix?: string;
}

// Columns (from the left): star (1), age right-aligned (4), title (the rest,
// truncated with …), feed (16 at a list width of 100+, 12 at 60+, none below).
export function feedColumnWidth(listWidth: number): number {
  return listWidth >= 100 ? 16 : listWidth >= 60 ? 12 : 0;
}
const cut = (s: string, n: number) => {
  const chars = Array.from(s);
  if (n <= 0) return "";
  return chars.length > n ? chars.slice(0, Math.max(0, n - 1)).join("") + "…" : s;
};
const pad = (s: string, n: number) => { const c = Array.from(s); return c.length >= n ? c.slice(0, n).join("") : s + " ".repeat(n - c.length); };

const PostRow = memo(function PostRow({ post, isSelected, onClick, width }: { post: PostWithState; isSelected: boolean; onClick?: () => void; width: number }) {
  const ref = useRef<DOMElement>(null);
  useClickable(ref, { onClick });
  const theme = useTheme();
  const untitledMode = useUntitledMode();
  const feedW = feedColumnWidth(width);
  // " ★ 12m  title…  feed " → 1 pad + 1 star + 1 + 4 age + 2 + title + (2 + feed) + 1 pad
  const titleW = Math.max(4, width - 2 - 1 - 1 - 4 - 2 - (feedW ? feedW + 2 : 0));
  const age = relativeAge(post.pubDate);
  return (
    <Box ref={ref} paddingX={1}>
      <Text inverse={isSelected} dimColor={!!post.read && !isSelected} wrap="truncate">
        {post.starred ? "★" : " "} <Text color={theme.title}>{age.padStart(4)}</Text>  {pad(cut(postTitle(post, untitledMode), titleW), titleW)}
        {feedW ? <Text dimColor>  {pad(cut(post.feedTitle, feedW), feedW)}</Text> : null}
      </Text>
    </Box>
  );
});

/** Rows available for posts: the full height when everything fits, else minus the indicator rows that will show. */
export function visibleRows(height: number, total: number, scrollOffset: number): number {
  if (total <= height) return height;
  const above = scrollOffset > 0 ? 1 : 0;
  let count = height - above;
  if (scrollOffset + count < total) count -= 1;     // room for the ↓ row
  return Math.max(1, count);
}

export function PostList({ posts, selectedIndex, width, height, scrollOffset = 0, emptyMessage = "No posts", onRowClick, onWheel, moreBelowSuffix = "" }: PostListProps) {
  const listRef = useRef<DOMElement>(null);
  useClickable(listRef, { onWheel: (dir) => onWheel?.(dir) });
  const { columns } = useTerminalSize();
  const listWidth = width ?? columns;
  if (posts.length === 0) {
    return (
      <Box paddingX={1}>
        <Text dimColor>{emptyMessage}</Text>
      </Box>
    );
  }

  // The indicator rows exist only when there is something above or below;
  // a list that fits uses every row for posts.
  const visibleCount = height ? visibleRows(height, posts.length, scrollOffset) : posts.length;
  const visiblePosts = posts.slice(scrollOffset, scrollOffset + visibleCount);
  const hasMoreAbove = scrollOffset > 0;
  const hasMoreBelow = scrollOffset + visibleCount < posts.length;

  return (
    <Box ref={listRef} flexDirection="column" width={width} height={height}>
      {hasMoreAbove ? <Box height={1}><Text dimColor> ↑ {scrollOffset} more</Text></Box> : null}
      {visiblePosts.map((post, i) => {
        const actualIndex = i + scrollOffset;
        return (
          <PostRow key={post.id} post={post} isSelected={actualIndex === selectedIndex} width={listWidth} onClick={onRowClick ? () => onRowClick(actualIndex) : undefined} />
        );
      })}
      {hasMoreBelow ? <Box height={1}><Text dimColor> ↓ {posts.length - scrollOffset - visibleCount} more{moreBelowSuffix}</Text></Box> : null}
    </Box>
  );
}
