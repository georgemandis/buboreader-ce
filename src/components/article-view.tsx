import { useTextWidth, capWidth } from "../render/text-width";
import React, { useMemo } from "react";
import { Box, Text } from "ink";
import { Database } from "bun:sqlite";
import type { PostWithState } from "../types";
import { htmlToMarkdown } from "../render/html-to-md";
import { ContentRenderer } from "../render/content";
import { getPostMarkdown } from "../render/post-cache";
import { replaceImagesWithPlaceholders } from "../render/images";
import { useTheme } from "../theme/context";
import { postTitle, useUntitledMode } from "../render/untitled";
import { articleDate } from "../render/dates";
import { plural } from "../render/plural";
import { extractImages } from "../render/images";
import { useClickable } from "../input/mouse-context";
import { useRef } from "react";
import type { DOMElement } from "ink";

interface ArticleViewProps {
  post: PostWithState | null;
  db?: Database;
  width?: number;
  height?: number;
  scrollOffset?: number;
  onClampedOffset?: (offset: number) => void;
  onImageClick?: (n: number) => void;
  /** A plain click on "Open in browser" or on a URL line (the terminal gave Bubo the click). */
  onLinkClick?: (url: string) => void;
  /** The whole article, fetched from the post's site: drawn in place of the feed's version, and said so in the meta line. */
  full?: { markdown: string; host: string; kind?: "post" | "linked" } | null;
  /** One is kept for this post and f would show it. */
  fullReady?: boolean | "post" | "linked" | null;
}

export const ArticleView = React.memo(function ArticleView({ post, db, width: available, height, scrollOffset = 0, onClampedOffset, onImageClick, onLinkClick, full = null, fullReady = null }: ArticleViewProps) {
  // The reader's text-width cap (Settings): on a wide terminal the article stops at a readable measure.
  const cap = useTextWidth();
  const width = available ? capWidth(available, cap) : cap || undefined;
  const theme = useTheme();
  const untitledMode = useUntitledMode();
  const linkRef = useRef<DOMElement>(null);
  useClickable(linkRef, { onClick: () => { if (post?.link) onLinkClick?.(post.link); } });
  // Hooks run before the early return so the hook count is stable whether or
  // not a post is selected (rules of hooks).
  // Fetch content lazily when db is provided, otherwise use post's own content
  const { markdown, imageCount } = useMemo(() => {
    if (!post) return { markdown: "", imageCount: 0 };
    // The whole article, fetched from the post's site, when the reader asked for it; the feed's version otherwise.
    const raw = full ? full.markdown : db ? getPostMarkdown(db, post.id) : htmlToMarkdown(post.content || post.summary || "");
    // Images render as numbered placeholders (with absolute URLs); the viewer
    // shows them on demand. The count comes from the raw markdown.
    return { markdown: replaceImagesWithPlaceholders(raw, post.link || ""), imageCount: extractImages(raw, post.link || "").length };
  }, [post?.id, full?.markdown]);

  if (!post) {
    return (
      <Box paddingX={1}>
        <Text dimColor>Select a post to read</Text>
      </Box>
    );
  }

  const osc8Link = post.link ? `\x1b]8;;${post.link}\x07Open in browser\x1b]8;;\x07` : null;

  // Extract domain from post link
  let domain = "";
  try { domain = new URL(post.link).hostname; } catch {}

  // Build meta parts: feed title, author, domain, date
  const metaParts = [post.feedTitle];
  if (post.author) metaParts.push(post.author);
  if (domain) metaParts.push(domain);
  const when = articleDate(post.pubDate);
  if (when) metaParts.push(when);
  if (imageCount) metaParts.push(plural(imageCount, "image"));
  if (full) metaParts.push(`${full.kind === "linked" ? "Linked article" : "Full article"} · from ${full.host}`);
  else if (fullReady) metaParts.push(`${fullReady === "linked" ? "Linked" : "Full"} article ready (f)`);
  const metaLine = metaParts.join(" · ");

  // Header line count for height calculation: title + meta + separator, always.
  const headerLineCount = 3;

  return (
    <Box flexDirection="column" paddingX={1} width={width} height={height} overflowY="hidden">
      {/* Fixed header; a starred post carries its star before the title so the height never changes */}
      <Text bold>{post.starred ? <Text color={theme.title}>★ </Text> : null}{postTitle(post, untitledMode)}</Text>
      <Text dimColor>{metaLine}</Text>
      <Text>{"─".repeat(Math.min(width || 60, 60))}</Text>

      {/* Scrollable content */}
      <ContentRenderer
        markdown={markdown}
        width={width ? width - 2 : undefined}
        height={height ? height - headerLineCount - (osc8Link ? 2 : 0) : undefined}
        scrollOffset={scrollOffset}
        onClampedOffset={onClampedOffset}
        onImageClick={onImageClick}
        onLinkClick={onLinkClick}
      />

      {osc8Link && (
        <Box marginTop={1} ref={linkRef}>
          <Text>{osc8Link}</Text>
        </Box>
      )}
    </Box>
  );
});
