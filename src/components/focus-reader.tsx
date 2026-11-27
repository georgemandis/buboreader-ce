import { useTextWidth, centrePad } from "../render/text-width";
import React, { useState, useMemo, useEffect, useRef } from "react";
import { Box, Text, useInput, useStdout } from "ink";
import { Database } from "bun:sqlite";
import { useTheme } from "../theme/context";
import { postTitle, useUntitledMode } from "../render/untitled";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { isMouseReport } from "../input/mouse";
import { ArticleView } from "./article-view";
import { ImageViewer } from "./image-viewer";
import { extractImages } from "../render/images";
import { getPostMarkdown } from "../render/post-cache";
import { useProtocolStore } from "../images/protocol-context";
import type { PostWithState } from "../types";
import { useChrome, type Hint } from "./chrome";
import { plural } from "../render/plural";
import { LINK_CLICK_NOTICE } from "./notices";
import { isBack, isHalfDown, isHalfUp } from "../input/keys";

// One article at full width with a position strip that keeps the list
// context. n/p walk the sequence without leaving the article. Posts, Starred,
// Search and Popular all render this; Popular passes readOnly.
export interface FocusStrip { label: string; heat?: 1 | 2 | 3 | 4 }
export interface FocusReaderProps {
  db: Database;
  posts: PostWithState[];
  index: number;
  onIndexChange: (index: number) => void;
  onBack: () => void;
  strip: FocusStrip;
  readOnly?: boolean;
  /** A post became the current one by n/p (not fired when readOnly). */
  onOpen?: (post: PostWithState) => void;
  onToggleStar?: (post: PostWithState) => void;
  onToggleRead?: (post: PostWithState) => void;
  followOffer?: { feedTitle: string; onFollow: () => void };
  width?: number;
  height?: number;
  notice?: string;
}

const truncate = (s: string, n: number) => (n <= 1 ? "" : Array.from(s).length > n ? Array.from(s).slice(0, n - 1).join("") + "…" : s);

export function FocusReader({ db, posts, index, onIndexChange, onBack, strip, readOnly = false, onOpen, onToggleStar, onToggleRead, followOffer, width, height, notice }: FocusReaderProps) {
  const theme = useTheme();
  const untitledMode = useUntitledMode();
  const textCap = useTextWidth();   // with a text-width cap the article sits in the middle of the screen
  const { stdout } = useStdout();
  const size = useTerminalSize();
  const w = width ?? size.columns;
  const h = height ?? size.rows - 4;
  const post = posts[index] ?? null;
  const [scroll, setScroll] = useState(0);
  const [imageIndex, setImageIndex] = useState<number | null>(null);
  const protocolStore = useProtocolStore();
  const [imageProtocol, setImageProtocol] = useState(() => protocolStore.get());
  const [flash, setFlash] = useState("");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const say = (t: string) => { setFlash(t); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setFlash(""), 2000); };
  useEffect(() => { setScroll(0); setImageIndex(null); }, [post?.id]);
  const images = useMemo(() => (post ? extractImages(getPostMarkdown(db, post.id), post.link || "") : []), [db, post?.id]);

  const hints = useMemo<Hint[]>(() => imageIndex !== null ? [] : [
    { key: "n/p", label: "next/prev", priority: 1 }, { key: "j/k", label: "scroll", priority: 1 },
    ...(readOnly ? [] : [{ key: "s", label: post?.starred ? "unstar" : "star", priority: 2 }, { key: "m", label: "read/unread", priority: 2 }]),
    { key: "y", label: "copy link", priority: 2 }, ...(images.length ? [{ key: "i", label: plural(images.length, "image"), priority: 3 }] : []),
    ...(followOffer ? [{ key: "a", label: "follow", priority: 2 }] : []),
    { key: "^d/^u", label: "½ page", priority: 7 }, { key: "g/G", label: "top/end", priority: 7 }, { key: "Space", label: "page", priority: 8 }, { key: "Esc/u", label: "back", priority: 0 },
  ], [imageIndex, readOnly, post?.starred, !!followOffer, images.length]);
  useChrome({ hints });

  const go = (to: number) => {
    const next = Math.max(0, Math.min(to, posts.length - 1));
    if (next === index || !posts[next]) return;
    onIndexChange(next);
    if (!readOnly) onOpen?.(posts[next]);
  };
  const half = Math.max(1, Math.floor(h / 2));

  useInput((input, key) => {
    if (isMouseReport(input)) return;
    if (imageIndex !== null) {
      if (key.escape || input === "i" || input === "q" || input === "u") { setImageIndex(null); return; }
      if (input === "n" || input === "j" || key.downArrow || key.rightArrow) { setImageIndex(i => Math.min((i ?? 0) + 1, images.length - 1)); return; }
      if (input === "p" || input === "k" || key.upArrow || key.leftArrow) { setImageIndex(i => Math.max((i ?? 0) - 1, 0)); return; }
      if (input === "b") { protocolStore.set("halfblock"); setImageProtocol("halfblock"); return; }
      return;
    }
    if (isBack(input, key)) { onBack(); return; }
    if (input === "n") go(index + 1);
    if (input === "p") go(index - 1);
    if (input === "j" || key.downArrow) setScroll(o => o + 1);
    if (input === "k" || key.upArrow) setScroll(o => Math.max(0, o - 1));
    if (isHalfDown(input, key) || key.pageDown || input === " ") setScroll(o => o + half);
    if (isHalfUp(input, key) || key.pageUp) setScroll(o => Math.max(0, o - half));
    if (input === "g") setScroll(0);
    if (input === "G") setScroll(99999);
    if (input === "i") { if (images.length > 0) setImageIndex(0); else say("No images in this post"); }
    if (input === "y" && post?.link) { stdout?.write(`\x1b]52;c;${Buffer.from(post.link).toString("base64")}\x07`); say("Copied link to clipboard"); }
    if (input === "a" && followOffer) followOffer.onFollow();
    if (!readOnly && post) {
      if (input === "s") onToggleStar?.(post);
      if (input === "m") onToggleRead?.(post);
    }
  });

  if (!post) return <Box paddingX={1}><Text dimColor>Nothing to read.</Text></Box>;
  // "▪▪  Popular · today · 3/18 · n next · p prev   Next title…": the hints
  // always fit; only the next title gives way.
  const next = posts[index + 1];
  const heat = strip.heat ? "▪".repeat(strip.heat) + "  " : "";
  const fixed = `${heat}${strip.label} · ${index + 1}/${posts.length} · n next · p prev`;
  const room = w - 2 - fixed.length - 3;
  const stripText = next && room > 4 ? `${fixed}   ${truncate(postTitle(next, untitledMode), room)}` : truncate(fixed, w - 2);
  const stripLines = 1 + (followOffer ? 1 : 0) + (flash || notice ? 1 : 0);

  if (imageIndex !== null) {
    return (
      <Box paddingX={1} flexDirection="column">
        <Text dimColor>{stripText}</Text>
        <ImageViewer images={images} index={imageIndex} width={w - 2} height={h - 4} protocol={imageProtocol} top={2 + 1 + 2} left={1} />
      </Box>
    );
  }
  return (
    <Box flexDirection="column" paddingX={1}>
      <Text dimColor>{stripText}</Text>
      {followOffer ? <Text dimColor>You don't follow {followOffer.feedTitle}. <Text color={theme.accent}>a</Text> subscribes.</Text> : null}
      {(flash || notice) ? <Text color={theme.success}>{flash || notice}</Text> : null}
      <Box paddingLeft={centrePad(w - 2, textCap)}>
      <ArticleView post={post} db={db} width={w - 2} height={h - stripLines} scrollOffset={scroll} onClampedOffset={setScroll} onImageClick={n => { if (images.length >= n) setImageIndex(n - 1); }} onLinkClick={url => { stdout?.write(`\x1b]52;c;${Buffer.from(url).toString("base64")}\x07`); say(LINK_CLICK_NOTICE); }} />
      </Box>
    </Box>
  );
}
