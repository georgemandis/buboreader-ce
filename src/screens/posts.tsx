import { savedRoom, LIMIT_MESSAGES } from "../edition/limits";
import { useUntitledMode } from "../render/untitled";
import { LOCAL_CONTEXT, type SessionContext } from "../edition/context";
import { complete, suggest } from "../search/suggest";
import { editLine } from "../input/line-edit";
import { LineText } from "../components/line-input";
import { Ghost, useSuggestContext, POST_FIELDS, POSTS_REMINDER } from "../components/filter-hints";
import React, { useState, useMemo, useCallback, useRef, useEffect } from "react";
import { Box, Text, useInput, useStdout, type DOMElement } from "ink";
import { useClickable } from "../input/mouse-context";
import { isMouseReport } from "../input/mouse";
import { useTheme } from "../theme/context";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { Database } from "bun:sqlite";
import { PostList } from "../components/post-list";
import { ArticleView } from "../components/article-view";
import * as q from "../db/queries";
import { renderMarkdown, useLinkMode } from "../render/content";
import { getPostMarkdown, isPostCached } from "../render/post-cache";
import { useFullArticle, fullArticleHints, LINK_QUESTION, type FullArticleDeps } from "../hooks/use-full-article";
import { filterPosts } from "./post-filter";
import { ImageViewer } from "../components/image-viewer";
import { Dialog } from "../components/dialog";
import { extractImages } from "../render/images";
import { useProtocolStore } from "../images/protocol-context";
import type { PostWithState } from "../types";
import { FocusReader } from "../components/focus-reader";
import type { ReadingLayout } from "../app-settings";
import { useChrome, type Hint } from "../components/chrome";
import type { HomeSelection } from "./screen";
import { plural } from "../render/plural";
import { isBack } from "../input/keys";

const ESC: Hint = { key: "Esc/u", label: "back", priority: 0 };
// Defined in a leaf module: the focus reader shows it too, and importing it from here made a cycle (posts ↔ focus-reader) that some bundler versions never finish loading.
export { LINK_CLICK_NOTICE } from "../components/notices";
import { LINK_CLICK_NOTICE } from "../components/notices";
const NAV: Hint[] = [{ key: "^d/^u", label: "½ page", priority: 7 }, { key: "g/G", label: "top/end", priority: 7 }, { key: "Space/b", label: "page", priority: 8 }];
/** Hint sets for the list screens; Home reuses them. */
export const POSTS_HINTS = {
  list: (o: { starred: boolean; showRead: boolean; panes: boolean; home?: boolean; images?: number }): Hint[] => [
    { key: "j/k", label: "move", priority: 1 }, { key: "Enter", label: "read", priority: 1 },
    { key: "m", label: "read/unread", priority: 1 }, { key: "s", label: o.starred ? "unstar" : "star", priority: 2 },
    { key: "y", label: "copy link", priority: 2 }, { key: "/", label: "filter", priority: 3 },
    ...(o.panes ? [{ key: "h/l", label: "panes", priority: 4 }] : []),
    { key: "M", label: "mark all", priority: 5 }, ...(o.home ? [] : [{ key: "S", label: "save search", priority: 6 }]),
    ...(o.starred ? [] : [{ key: "r", label: o.showRead ? "hide read" : "show read", priority: 6 }]),
    ...(o.images ? [{ key: "i", label: plural(o.images, "image"), priority: 3 }] : []), ...NAV, o.home ? { key: "q", label: "quit", priority: 0 } : ESC,
  ],
  article: (images: number): Hint[] => [{ key: "j/k", label: "scroll", priority: 1 }, { key: "h/l", label: "panes", priority: 1 }, { key: "y", label: "copy link", priority: 2 }, ...(images ? [{ key: "i", label: plural(images, "image"), priority: 3 }] : []), ...NAV, ESC],
  filter: [{ key: "Enter", label: "keep", priority: 0 }, { key: "Tab", label: "complete", priority: 3 }, { key: "Esc", label: "clear", priority: 0 }] as Hint[],
  saving: [{ key: "Enter", label: "save", priority: 0 }, { key: "Esc", label: "cancel", priority: 0 }] as Hint[],
};

interface PostsScreenProps {
  /** Test seam for the whole-article fetch (f). */
  fullArticleDeps?: FullArticleDeps;
  db: Database;
  userId: string;
  /** Hosted instance: the free tier keeps a limited number of saved searches. */
  ctx?: SessionContext;
  filter: "unread" | "starred" | "all";
  feedId?: number;
  category?: string;
  onBack: () => void;
  onActivePaneChange?: (pane: "left" | "right") => void;
  /** When set, a post that stays selected this long is marked read (0/undefined = off). */
  autoReadMs?: number;
  /** Start with this "/" filter applied (a saved search opened from Home or Settings). */
  initialFilterQuery?: string;
  /** Two panes (default) or focus; narrow terminals always use focus. */
  layout?: ReadingLayout;
  /** Breadcrumb context for the focus strip. */
  contextLabel?: string;
  /** Header breadcrumbs this screen publishes. */
  breadcrumbs?: string[];
  /** Home: focus layout, no breadcrumbs, no S, q in the footer; the rows Home keeps for its own lines. */
  home?: boolean;
  reserveRows?: number;
  emptyMessage?: string;
  /** Selection carried across screens (Home ↔ Posts). */
  initialSelection?: HomeSelection;
  onSelectionChange?: (s: HomeSelection) => void;
  /** The post under the cursor (or open), for a drain to save as the reader's place; null on unmount. */
  onCurrentPost?: (id: number | null) => void;
  /** A post to show first even when the filter would hide it (the resume post after a drained deploy). */
  pinPostId?: number;
  /** Home: whether the reader is open and whether a prompt owns the keys. */
  onHomeState?: (s: { reader: boolean; capturing: boolean }) => void;
  /** Read/star state changed (Home refreshes its numbers). */
  onChanged?: () => void;
}

function Divider({ height }: { height: number }) {
  const theme = useTheme();
  return (
    <Box flexDirection="column" width={1}>
      <Text color={theme.rule}>{"│\n".repeat(height).trimEnd()}</Text>
    </Box>
  );
}

export function PostsScreen({ db, userId, ctx = LOCAL_CONTEXT, filter, feedId, category, onBack, onActivePaneChange, autoReadMs, initialFilterQuery = "", layout = "panes", contextLabel, breadcrumbs, home = false, reserveRows = 0, emptyMessage: emptyOverride, initialSelection, onSelectionChange, onCurrentPost, pinPostId, onHomeState, onChanged, fullArticleDeps }: PostsScreenProps) {
  const [selectedIndex, setSelectedIndex] = useState(initialSelection?.index ?? 0);
  // Focus reader (focus layout or narrow terminal): open over the list.
  const [focusOpen, setFocusOpen] = useState(false);
  const [activePane, setActivePane] = useState<"list" | "article">("list");
  const [refreshKey, setRefreshKey] = useState(0);
  const [listScrollOffset, setListScrollOffset] = useState(initialSelection?.scroll ?? 0);
  const [articleScrollOffset, setArticleScrollOffset] = useState(0);
  const [showRead, setShowRead] = useState(filter === "all");
  // "/" quick filter: substring narrowing by title/feed title. `filterEditing`
  // routes keystrokes to the query; a committed (Enter) query persists.
  const [filterQuery, setFilterQuery] = useState(initialSelection?.filter ?? initialFilterQuery);
  const [filterEditing, setFilterEditing] = useState(false);
  const [filterCursor, setFilterCursor] = useState<number | null>(null);   // null: at the end
  useEffect(() => { if (!filterEditing) setFilterCursor(null); }, [filterEditing]);
  const suggestCtx = useSuggestContext(db, userId, POST_FIELDS);
  // Shift+M: confirmation before marking every visible post read.
  const [confirmMarkAll, setConfirmMarkAll] = useState(false);
  // Shift+S: naming prompt for saving the current filter (null = closed).
  const [savingName, setSavingName] = useState<string | null>(null);
  const [savingCursor, setSavingCursor] = useState<number | null>(null);
  useEffect(() => { if (savingName === null) setSavingCursor(null); }, [savingName === null]);
  // Transient status line (e.g. after yanking a link); cleared after a moment.
  const [notice, setNotice] = useState("");
  // On-demand image viewer: null = closed, otherwise index into `images`.
  const [imageIndex, setImageIndex] = useState<number | null>(null);
  const protocolStore = useProtocolStore();
  const [imageProtocol, setImageProtocol] = useState(() => protocolStore.get());
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showNotice = useCallback((text: string) => {
    setNotice(text);
    if (noticeTimer.current) clearTimeout(noticeTimer.current);
    noticeTimer.current = setTimeout(() => setNotice(""), 2000);
  }, []);
  useEffect(() => () => { if (noticeTimer.current) clearTimeout(noticeTimer.current); }, []);
  const warmGen = useRef(0);
  const { stdout } = useStdout();
  const { columns, rows } = useTerminalSize();
  const theme = useTheme();

  // Available height for the content area (total rows minus header ~2 and footer ~2, minus Home's own lines)
  const availableHeight = rows - 4 - reserveRows;

  const effectiveFilter = showRead ? "all" : filter;

  const untitledMode = useUntitledMode();
  const allPosts = useMemo(() => {
    const excerpts = untitledMode === "text";   // only a reader who asked for first words pays for them
    const list = q.getUserPostList(db, userId, { filter: effectiveFilter, feedId, category, excerpts });
    const pinned = pinPostId !== undefined ? q.getUserPost(db, userId, pinPostId, { excerpts }) : null;
    return pinned ? [pinned, ...list.filter(p => p.id !== pinned.id)] : list;
  }, [refreshKey, effectiveFilter, feedId, category, pinPostId, untitledMode]);
  // Posts auto-marked read while lingering stay in the list (with the read
  // flag flipped) until the next refresh, so nothing vanishes mid-read.
  const [lingerRead, setLingerRead] = useState<Set<number>>(() => new Set());
  // Focus reader: star/read toggles while reading update these overrides
  // instead of refetching, so the sequence and the current post never move.
  const [overrides, setOverrides] = useState<Map<number, { read?: number; starred?: number }>>(() => new Map());
  const posts = useMemo(() => {
    const narrowed = filterPosts(allPosts, filterQuery);
    if (lingerRead.size === 0 && overrides.size === 0) return narrowed;
    return narrowed.map(p => {
      const o = overrides.get(p.id);
      const read = o?.read ?? (!p.read && lingerRead.has(p.id) ? 1 : p.read);
      return o || read !== p.read ? { ...p, read, starred: o?.starred ?? p.starred } : p;
    });
  }, [allPosts, filterQuery, lingerRead, overrides]);
  useEffect(() => { setOverrides(new Map()); }, [refreshKey]);   // a real refresh supersedes the overrides

  // Keep the selection inside the list after any refresh.
  useEffect(() => { if (selectedIndex > posts.length - 1) setSelectedIndex(Math.max(0, posts.length - 1)); }, [posts.length]);
  const selectedPost = posts[selectedIndex] ?? null;
  const selectedPostId = selectedPost?.id;
  const selectedUnread = selectedPost ? !selectedPost.read : false;
  useEffect(() => {
    if (!autoReadMs || selectedPostId === undefined || !selectedUnread) return;
    const t = setTimeout(() => {
      q.setRead(db, userId, selectedPostId, true, { opened: false });   // a linger is not an explicit open: Popular ignores it
      setLingerRead(prev => new Set(prev).add(selectedPostId));
    }, autoReadMs);
    return () => clearTimeout(t);
  }, [autoReadMs, selectedPostId, selectedUnread, db, userId]);
  const focusMode = home || layout === "focus" || columns < 80;
  // The whole article on demand (f), for the article beside the list. In focus mode the reader over the list has its own.
  const reader = useMemo(() => ({ userId, ctx, deps: fullArticleDeps }), [userId, ctx, fullArticleDeps]);
  const feedMarkdown = useMemo(() => (selectedPost ? getPostMarkdown(db, selectedPost.id) : ""), [db, selectedPost?.id]);
  const fullArticle = useFullArticle(db, focusMode ? null : reader, selectedPost, feedMarkdown, fullArticleDeps);
  useEffect(() => { setArticleScrollOffset(0); }, [fullArticle.showing]);
  const images = useMemo(() => selectedPost ? extractImages(fullArticle.full?.markdown ?? feedMarkdown, selectedPost.link || "") : [], [selectedPost?.id, feedMarkdown, fullArticle.full?.markdown]);
  // The reader is open only while there is a post to read and we are in focus mode (a resize can end it).
  const readerOpen = focusOpen && focusMode && selectedPost !== null;
  useEffect(() => { if (focusOpen && !readerOpen) setFocusOpen(false); }, [focusOpen, readerOpen]);
  const listWidth = focusMode ? columns : Math.floor(columns * 0.35);
  const articleWidth = focusMode ? columns : columns - listWidth - 1; // -1 for divider

  const listVisibleCount = availableHeight - 2; // -2 for scroll indicators

  // Keep a post, not an index, across hand-offs and filter changes: the list
  // behind an index differs between Home and Posts and shifts as posts arrive.
  const scrollFor = useCallback((index: number, offset: number) => (index < offset ? index : index >= offset + listVisibleCount ? index - listVisibleCount + 1 : offset), [listVisibleCount]);
  const keepId = useRef<number | null>(null);
  useEffect(() => {
    const id = initialSelection?.postId;
    const i = id !== undefined ? posts.findIndex(p => p.id === id) : -1;
    const index = i >= 0 ? i : Math.min(initialSelection?.index ?? 0, Math.max(0, posts.length - 1));
    setSelectedIndex(index);
    setListScrollOffset(scrollFor(index, initialSelection?.scroll ?? 0));
  }, []);   // mount only
  useEffect(() => {
    if (keepId.current === null) return;
    const i = posts.findIndex(p => p.id === keepId.current);
    const index = i >= 0 ? i : 0;
    setSelectedIndex(index);
    setListScrollOffset(offset => scrollFor(index, offset));
    setArticleScrollOffset(0);
  }, [filterQuery]);

  // Chrome: breadcrumbs plus the hints for whatever owns the keys right now.
  // The focus reader, image viewer and dialog publish their own while open.
  const hints = useMemo<Hint[]>(() => {
    if (readerOpen || imageIndex !== null || confirmMarkAll) return [];
    if (fullArticle.choices) return fullArticleHints(fullArticle);
    if (savingName !== null) return POSTS_HINTS.saving;
    if (filterEditing) return POSTS_HINTS.filter;
    // f and F sit before the last hint (back or quit). F belongs to the article pane alone: on Home it opens Feeds.
    const withFull = (list: Hint[], refetch: boolean) => [...list.slice(0, -1), ...fullArticleHints(fullArticle, refetch), list[list.length - 1]!];
    if (!focusMode && activePane === "article") return withFull(POSTS_HINTS.article(images.length), true);
    return withFull(POSTS_HINTS.list({ starred: filter === "starred", showRead, panes: !focusMode, home, images: images.length }), false);
  }, [readerOpen, imageIndex, confirmMarkAll, savingName, filterEditing, focusMode, activePane, filter, showRead, home, images.length, fullArticle.offered, fullArticle.showing, !!fullArticle.choices]);
  useChrome(home ? { hints } : { breadcrumbs: breadcrumbs ?? [contextLabel ?? (filter === "starred" ? "Starred" : "Posts")], hints });
  const capturing = readerOpen || imageIndex !== null || confirmMarkAll || filterEditing || savingName !== null || !!fullArticle.choices;
  useEffect(() => { onHomeState?.({ reader: readerOpen, capturing }); }, [readerOpen, capturing]);
  useEffect(() => { onSelectionChange?.({ index: selectedIndex, scroll: listScrollOffset, filter: filterQuery, postId: posts[selectedIndex]?.id }); }, [selectedIndex, listScrollOffset, filterQuery, posts]);
  useEffect(() => { onCurrentPost?.(selectedPostId ?? null); }, [selectedPostId]);
  useEffect(() => () => { onCurrentPost?.(null); }, []);
  useEffect(() => { if (refreshKey > 0) onChanged?.(); }, [refreshKey]);

  // Pre-warm caches for nearby posts, one per event-loop tick so paint and
  // input processing always preempt warm work. A moved selection abandons
  // the in-flight chain via the generation counter.
  const linkMode = useLinkMode();
  const warmCache = useCallback((index: number) => {
    const gen = ++warmGen.current;
    const targets: number[] = [];
    for (let i = Math.max(0, index - 2); i <= Math.min(posts.length - 1, index + 2); i++) {
      const p = posts[i];
      if (p && !isPostCached(p.id)) targets.push(p.id);
    }
    const warmNext = () => {
      if (gen !== warmGen.current) return;
      const id = targets.shift();
      if (id === undefined) return;
      renderMarkdown(getPostMarkdown(db, id), { links: linkMode });
      setTimeout(warmNext, 0);
    };
    if (targets.length > 0) setTimeout(warmNext, 0);
  }, [posts, db, linkMode]);

  // Select a post and keep scroll offset in sync
  const selectPost = useCallback((newIndex: number) => {
    setImageIndex(null);
    setSelectedIndex(newIndex);
    setArticleScrollOffset(0);
    setListScrollOffset(offset => {
      if (newIndex < offset) return newIndex;
      if (newIndex >= offset + listVisibleCount) return newIndex - listVisibleCount + 1;
      return offset;
    });
    warmCache(newIndex);
  }, [listVisibleCount, warmCache]);

  // Mouse: click a row to select it (click the selected row = Enter); wheel
  // over the list moves the selection; click/wheel over the article pane
  // activates/scrolls it.
  const handleRowClick = useCallback((index: number) => {
    const post = posts[index];
    if (!post) return;
    if (index === selectedIndex && activePane === "list") {
      q.setRead(db, userId, post.id, true, { opened: true });
      if (focusMode) { setLingerRead(prev => new Set(prev).add(post.id)); setFocusOpen(true); }   // keep it in the sequence under the reader
      else setRefreshKey(k => k + 1);
      return;
    }
    if (activePane !== "list") { setActivePane("list"); onActivePaneChange?.("left"); }
    selectPost(index);
  }, [posts, selectedIndex, activePane, db, userId, columns, selectPost, onActivePaneChange]);
  const handleListWheel = useCallback((dir: 1 | -1) => {
    selectPost(Math.max(0, Math.min(selectedIndex + dir, posts.length - 1)));
  }, [selectedIndex, posts.length, selectPost]);
  const articleRef = useRef<DOMElement>(null);
  useClickable(articleRef, {
    onClick: () => { if (activePane !== "article") { setActivePane("article"); onActivePaneChange?.("right"); } },
    onWheel: (dir) => setArticleScrollOffset(o => Math.max(0, o + dir * 3)),
  });
  const openImage = useCallback((n: number) => { if (images.length >= n) setImageIndex(n - 1); }, [images.length]);
  // A plain click on a link: the terminal gave the click to Bubo (mouse mode), so copy it and say how to open it.
  const clickLink = useCallback((url: string) => {
    stdout?.write(`\x1b]52;c;${Buffer.from(url).toString("base64")}\x07`);
    showNotice(LINK_CLICK_NOTICE);
  }, [stdout, showNotice]);

  // Reset selection to the top (used when the filter changes)
  const resetSelection = useCallback(() => {
    setSelectedIndex(0);
    setListScrollOffset(0);
    setArticleScrollOffset(0);
  }, []);

  useInput((input, key) => {
    if (isMouseReport(input)) return; // the MouseProvider owns these
    if (readerOpen) return;           // the FocusReader owns the keys
    // Image viewer is open: it owns the keys.
    if (imageIndex !== null) {
      if (key.escape || input === "i" || input === "q" || input === "u") { setImageIndex(null); return; }
      if (input === "n" || input === "j" || input === "l" || key.downArrow || key.rightArrow) { setImageIndex(i => Math.min((i ?? 0) + 1, images.length - 1)); return; }
      if (input === "p" || input === "k" || input === "h" || key.upArrow || key.leftArrow) { setImageIndex(i => Math.max((i ?? 0) - 1, 0)); return; }
      if (input === "b") { protocolStore.set("halfblock"); setImageProtocol("halfblock"); return; }
      return;
    }

    // Mark-all confirmation is open: the Dialog owns y/n/Esc.
    if (confirmMarkAll) return;

    // Save-filter prompt is open: keystrokes edit the name.
    if (savingName !== null) {
      if (key.escape) { setSavingName(null); return; }
      if (key.return) {
        const name = savingName.trim();
        if (name && savedRoom(db, userId, ctx, name) === 0) { setSavingName(null); showNotice(LIMIT_MESSAGES.saved); return; }
        if (name) {
          q.saveFilter(db, userId, name, filterQuery);
          showNotice(`Saved "${name}": on the Home strip and in Settings → Saved searches`);
          setSavingName(null);
        }
        return;
      }
      const r = editLine({ value: savingName, cursor: savingCursor ?? savingName.length }, input, key, { max: 60 });
      if (r.handled) { setSavingName(r.value); setSavingCursor(r.cursor); }
      return;
    }

    // Being asked which link to fetch (and nothing above is covering the question): a number answers,
    // Esc (or f) drops the question, nothing else is heard.
    if (fullArticle.choices && !filterEditing && savingName === null && !confirmMarkAll) {
      if (key.escape || input === "f") fullArticle.dismiss();
      else if (/^[1-9]$/.test(input)) fullArticle.choose(Number(input));
      return;
    }

    // Filter prompt is open: keystrokes edit the query.
    if (filterEditing) {
      const keep = () => { keepId.current = selectedPost?.id ?? null; };
      if (key.escape) { keep(); setFilterQuery(""); setFilterEditing(false); return; }
      if (key.return) { setFilterEditing(false); return; }
      if (key.tab) { const next = complete(filterQuery, suggestCtx); if (next !== filterQuery) { keep(); setFilterQuery(next); setFilterCursor(null); } return; }
      // Everything else edits the line where the cursor is (input/line-edit.ts).
      const r = editLine({ value: filterQuery, cursor: filterCursor ?? filterQuery.length }, input, key);
      if (r.handled) { if (r.value !== filterQuery) { keep(); setFilterQuery(r.value); } setFilterCursor(r.cursor); }
      return;
    }

    if (isBack(input, key)) {
      // On a filtered list, Esc (or u) clears the filter before it goes back; the cursor stays on its post.
      if (filterQuery) { keepId.current = selectedPost?.id ?? null; setFilterQuery(""); return; }
      onBack();
      return;
    }

    const pageSize = listVisibleCount;
    const halfPage = Math.max(1, Math.floor(pageSize / 2));

    // Ink hands us each stdin chunk as one string. Held-down keys over SSH can
    // arrive coalesced ("jjj"), so process printable chunks character by
    // character, accumulating list movement into a single selection change.
    const isSpecial = key.ctrl || key.meta || key.upArrow || key.downArrow || key.leftArrow || key.rightArrow || key.pageUp || key.pageDown || key.return;
    const chars = !isSpecial && input.length > 1 ? Array.from(input) : [input];
    let index = selectedIndex;
    let moved = false;
    const move = (to: number) => { index = Math.max(0, Math.min(to, posts.length - 1)); moved = true; };

    for (const ch of chars) {
      if (ch === "/") { setFilterEditing(true); break; }

      // Toggle show/hide read items (only relevant when base filter is "unread")
      if (ch === "r" && filter !== "starred") {
        setShowRead(v => !v);
        setSelectedIndex(0);
        setListScrollOffset(0);
        setRefreshKey(k => k + 1);
        return;
      }

      if (ch === "M") {
        if (posts.length > 0) setConfirmMarkAll(true); else showNotice("Nothing to mark");
        break;
      }
      if (ch === "S" && !home) {
        if (!filterQuery.trim()) showNotice("Type / to filter first, then S to save it");
        else if (savedRoom(db, userId, ctx) === 0) showNotice(LIMIT_MESSAGES.saved);
        else setSavingName("");
        break;
      }

      const current = posts[index] ?? null;
      if (ch === "f") { fullArticle.toggle(); break; }
      if (ch === "F" && activePane === "article") { fullArticle.refetch(); break; }
      if (ch === "i") {
        if (images.length > 0) setImageIndex(0); else showNotice("No images in this post");
        break;
      }
      if (ch === "y" && current?.link) {
        // OSC 52: copy to the local clipboard through the terminal (works over SSH).
        stdout?.write(`\x1b]52;c;${Buffer.from(current.link).toString("base64")}\x07`);
        showNotice("Copied link to clipboard");
        continue;
      }

      if (activePane === "list") {
        if (ch === "j" || key.downArrow) move(index + 1);
        if (ch === "k" || key.upArrow) move(index - 1);
        if (ch === "d" && key.ctrl) move(index + halfPage);
        if (ch === "u" && key.ctrl) move(index - halfPage);
        if (ch === " " || key.pageDown) move(index + pageSize);
        if (ch === "b" || key.pageUp) move(index - pageSize);
        if (ch === "g") move(0);
        if (ch === "G") move(posts.length - 1);
        if (ch === "l" || key.rightArrow) { if (focusMode) { if (current) { q.setRead(db, userId, current.id, true, { opened: true }); setLingerRead(prev => new Set(prev).add(current.id)); setFocusOpen(true); } } else { setActivePane("article"); onActivePaneChange?.("right"); } }
        if (ch === "s" && current) {
          q.setStarred(db, userId, current.id, !current.starred);
          setRefreshKey(k => k + 1);
        }
        if (ch === "m" && current) {
          q.setRead(db, userId, current.id, current.read ? false : true);
          setRefreshKey(k => k + 1);
        }
        if ((key.return || ch === "o") && current) {
          q.setRead(db, userId, current.id, true, { opened: true });
          if (focusMode) { setLingerRead(prev => new Set(prev).add(current.id)); setFocusOpen(true); }
          else setRefreshKey(k => k + 1);
        }
      } else {
        if (ch === "h" || key.leftArrow) { setActivePane("list"); onActivePaneChange?.("left"); }
        if (ch === "j" || key.downArrow) setArticleScrollOffset(o => o + 1);
        if (ch === "k" || key.upArrow) setArticleScrollOffset(o => Math.max(0, o - 1));
        if (ch === "d" && key.ctrl) setArticleScrollOffset(o => o + halfPage);
        if (ch === "u" && key.ctrl) setArticleScrollOffset(o => Math.max(0, o - halfPage));
        if (ch === " " || key.pageDown) setArticleScrollOffset(o => o + pageSize);
        if (ch === "b" || key.pageUp) setArticleScrollOffset(o => Math.max(0, o - pageSize));
        if (ch === "g") setArticleScrollOffset(0);
        if (ch === "G") setArticleScrollOffset(99999);
      }
    }
    if (moved) selectPost(index);
  });

  const markAllRead = useCallback(() => {
    const ids = posts.filter(p => !p.read).map(p => p.id);
    db.transaction(() => { for (const id of ids) q.setRead(db, userId, id, true); })();
    setConfirmMarkAll(false);
    setRefreshKey(k => k + 1);
    resetSelection();
    showNotice(`Marked ${plural(ids.length, "post")} as read`);
  }, [posts, db, userId, resetSelection, showNotice]);
  const markAllDialog = confirmMarkAll ? (
    <Box paddingX={1} paddingTop={1}>
      <Dialog
        title="Mark all as read"
        message={`Mark ${plural(posts.length, "post")} as read?${filterQuery ? ` (filter: ${filterQuery})` : ""}`}
        onConfirm={markAllRead}
        onCancel={() => setConfirmMarkAll(false)}
      />
    </Box>
  ) : null;

  // Top line of the list: the filter prompt/status when active, else the
  // show-read toggle indicator.
  const filterActive = filterEditing || filterQuery.length > 0;
  const readIndicator = savingName !== null ? (
    <Box paddingX={1}>
      <Text>
        <Text color={theme.accent} bold>Save search as: </Text>
        <LineText value={savingName} cursor={savingCursor ?? savingName.length} />
      </Text>
    </Box>
  ) : notice && !filterEditing ? (
    <Box paddingX={1}>
      <Text color={theme.success}>{notice}</Text>
    </Box>
  ) : filterActive ? (
    <Box paddingX={1}>
      <Text>
        <Text color={theme.accent} bold>/ </Text>
        <LineText value={filterQuery} cursor={filterCursor ?? filterQuery.length} showCursor={filterEditing} ghost={filterEditing ? suggest(filterQuery, suggestCtx) : null} />
        {filterEditing && !filterQuery ? <Text dimColor> {POSTS_REMINDER}</Text> : <Text dimColor> ({posts.length} of {allPosts.length})</Text>}
      </Text>
    </Box>
  ) : null;
  const emptyMessage = filterQuery ? "No matches" : emptyOverride ?? "No posts";

  // Focus mode (setting, or a narrow terminal): the list alone, and the
  // focus reader over it once a post is opened.
  if (focusMode) {
    if (readerOpen && selectedPost) {
      return (
        <FocusReader
          db={db} posts={posts} index={selectedIndex} onIndexChange={selectPost}
          onBack={() => setFocusOpen(false)}
          strip={{ label: contextLabel ?? (filter === "starred" ? "Starred" : "Posts") }}
          onOpen={p => { q.setRead(db, userId, p.id, true, { opened: true }); setLingerRead(prev => new Set(prev).add(p.id)); }}
          onToggleStar={p => { q.setStarred(db, userId, p.id, !p.starred); setOverrides(m => new Map(m).set(p.id, { ...m.get(p.id), starred: p.starred ? 0 : 1 })); }}
          onToggleRead={p => { q.setRead(db, userId, p.id, !p.read); setOverrides(m => new Map(m).set(p.id, { ...m.get(p.id), read: p.read ? 0 : 1 })); }}
          width={columns} height={availableHeight} notice={notice} reader={reader}
        />
      );
    }
    if (markAllDialog) return <Box flexDirection="column">{readIndicator}{markAllDialog}</Box>;
    return (
      <Box flexDirection="column">
        {readIndicator}
        <PostList posts={posts} selectedIndex={selectedIndex} width={columns} height={availableHeight - (readIndicator ? 1 : 0)} scrollOffset={listScrollOffset} emptyMessage={emptyMessage} onRowClick={handleRowClick} onWheel={handleListWheel} moreBelowSuffix={home ? " in Posts" : ""} />
      </Box>
    );
  }

  return (
    <Box height={availableHeight} flexDirection="column">
      {readIndicator}
      <Box flexGrow={1}>
        <Box width={listWidth} dimColor={activePane !== "list"}>
          <PostList posts={posts} selectedIndex={selectedIndex} width={listWidth} height={availableHeight - (readIndicator ? 1 : 0)} scrollOffset={listScrollOffset} emptyMessage={emptyMessage} onRowClick={handleRowClick} onWheel={handleListWheel} />
        </Box>
        <Divider height={availableHeight - (readIndicator ? 1 : 0)} />
        <Box ref={articleRef} width={articleWidth} paddingX={1} paddingTop={1} flexDirection="column" dimColor={activePane !== "article"}>
          {markAllDialog ? markAllDialog : imageIndex !== null && selectedPost ? (
            <ImageViewer images={images} index={imageIndex} width={articleWidth - 2} height={availableHeight - 1 - (readIndicator ? 1 : 0) - 3} protocol={imageProtocol} top={2 + (readIndicator ? 1 : 0) + 1 + 2} left={listWidth + 1 + 1} />
          ) : (
            <>
              {fullArticle.status ? <Text color={theme.success}>{fullArticle.status}</Text> : null}
              {fullArticle.choices ? <Text color={theme.accent}>{LINK_QUESTION}</Text> : null}
              {fullArticle.choices ? fullArticle.choices.map((c, i) => <Text key={c.url} wrap="truncate">{`  ${i + 1}  ${c.label}`}</Text>) : null}
              <ArticleView post={selectedPost} db={db} full={fullArticle.full} fullReady={fullArticle.ready} width={articleWidth - 2} height={availableHeight - 1 - (readIndicator ? 1 : 0) - (fullArticle.status ? 1 : 0) - (fullArticle.choices ? fullArticle.choices.length + 1 : 0)} scrollOffset={articleScrollOffset} onClampedOffset={setArticleScrollOffset} onImageClick={openImage} onLinkClick={clickLink} />
            </>
          )}
        </Box>
      </Box>
    </Box>
  );
}
