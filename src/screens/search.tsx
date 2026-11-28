import { editLine } from "../input/line-edit";
import React, { useState, useCallback, useEffect, useMemo } from "react";
import { Box, Text, useInput, useStdout } from "ink";
import { Dialog } from "../components/dialog";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { useTheme } from "../theme/context";
import { LineInput as TextInput, LineText } from "../components/line-input";
import { Database } from "bun:sqlite";
import { PostList } from "../components/post-list";
import { ArticleView } from "../components/article-view";
import * as q from "../db/queries";
import type { PostWithState } from "../types";
import { LOCAL_CONTEXT, type SessionContext } from "../edition/context";
import { limitsFor, savedRoom, LIMIT_MESSAGES } from "../edition/limits";
import { FocusReader } from "../components/focus-reader";
import type { ReadingLayout } from "../app-settings";
import { useChrome, type Hint } from "../components/chrome";
import { plural } from "../render/plural";
import { isBack, isHalfDown, isHalfUp } from "../input/keys";
import { runSearch } from "../search/run";
import { suggest, complete } from "../search/suggest";
import { FilterCheatSheet, Ghost, useSuggestContext, POST_FIELDS } from "../components/filter-hints";

interface SearchScreenProps {
  db: Database;
  userId: string;
  onBack: () => void;
  onSelectPost: (post: PostWithState) => void;
  onActivePaneChange?: (pane: "left" | "right") => void;
  /** Hosted instance: free accounts search titles only. */
  ctx?: SessionContext;
  layout?: ReadingLayout;
  /** A saved search opened from Home or Settings: run it at once. */
  initialQuery?: string;
  /** The saved search's name, for the header ("Saved / name"). */
  savedName?: string;
  /** Mark a result read after lingering on it this long (the reader's auto-read setting); 0 or absent: off. */
  autoReadMs?: number;
}

export function SearchScreen({ db, userId, onBack, onActivePaneChange, ctx = LOCAL_CONTEXT, layout = "panes", initialQuery, savedName, autoReadMs }: SearchScreenProps) {
  const { stdout } = useStdout();
  const [confirmMarkAll, setConfirmMarkAll] = useState(false);
  const [query, setQuery] = useState(initialQuery ?? "");
  // S saves the search in hand under a name; the free tier keeps three (the edition decides).
  const [savingName, setSavingName] = useState<string | null>(null);
  const [savingCursor, setSavingCursor] = useState<number | null>(null);   // null: at the end
  useEffect(() => { if (savingName === null) setSavingCursor(null); }, [savingName === null]);
  const [notice, setNotice] = useState("");
  const say = (text: string, ms = 5000) => { setNotice(text); setTimeout(() => setNotice(n => (n === text ? "" : n)), ms); };
  // Search speaks the / filter's language; this feeds the dim completion after the cursor.
  const suggestCtx = useSuggestContext(db, userId, POST_FIELDS);

  const [focusOpen, setFocusOpen] = useState(false);
  const [results, setResults] = useState<PostWithState[]>([]);
  const [mode, setMode] = useState<"input" | "browse">("input");
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [activePane, setActivePane] = useState<"list" | "article">("list");
  const [listScrollOffset, setListScrollOffset] = useState(0);
  const [articleScrollOffset, setArticleScrollOffset] = useState(0);
  const { columns, rows } = useTerminalSize();
  const theme = useTheme();

  const availableHeight = rows - 4;
  const focusMode = layout === "focus" || columns < 80;
  const [titlesOnly, setTitlesOnly] = useState(false);
  const readerOpen = focusOpen && focusMode && results.length > 0;
  useEffect(() => { if (focusOpen && !readerOpen) setFocusOpen(false); }, [focusOpen, readerOpen]);
  // Search input takes 2 lines (label + input), plus 2 for the titles-only notice, so the list has less height
  const inputLines = 2 + (mode === "browse" && titlesOnly ? 2 : 0) + (notice ? Math.ceil(notice.length / Math.max(10, (columns < 80 ? columns : Math.floor(columns * 0.35)) - 2)) : 0);
  const listHeight = availableHeight - inputLines;
  const listVisibleCount = listHeight - 2; // -2 for scroll indicators

  const selectedPost = results[selectedIndex] ?? null;
  const listWidth = columns < 80 ? columns : Math.floor(columns * 0.35);
  const articleWidth = columns < 80 ? columns : columns - listWidth - 1; // -1 for divider

  const selectPost = useCallback((newIndex: number) => {
    setSelectedIndex(newIndex);
    setArticleScrollOffset(0);
    setListScrollOffset(offset => {
      if (newIndex < offset) return newIndex;
      if (newIndex >= offset + listVisibleCount) return newIndex - listVisibleCount + 1;
      return offset;
    });
  }, [listVisibleCount]);

  const doSearch = useCallback((q_: string) => {
    if (!q_.trim()) return;
    const fullText = limitsFor(db, userId, ctx).fullTextSearch;
    setTitlesOnly(!fullText);
    setResults(runSearch(db, userId, q_, { fullText }));
    setSelectedIndex(0);
    setListScrollOffset(0);
    setArticleScrollOffset(0);
    setActivePane("list");
    onActivePaneChange?.("left");
    setMode("browse");
  }, [db, userId, ctx, onActivePaneChange]);

  useEffect(() => { if (initialQuery?.trim()) doSearch(initialQuery); }, []);   // a saved search opens on its results

  // Search is a place to read: the same keys as Posts. Results are a snapshot,
  // so a change is written to the database and patched into the list in place
  // (re-running the search would reshuffle it under the cursor).
  const patchResult = useCallback((id: number, change: { read?: number; starred?: number }) => setResults(rs => rs.map(p => (p.id === id ? { ...p, ...change } : p))), []);
  const markOpened = useCallback((p: PostWithState | null) => { if (!p || p.read) return; q.setRead(db, userId, p.id, true, { opened: true }); patchResult(p.id, { read: 1 }); }, [db, userId, patchResult]);
  const toggleRead = useCallback((p: PostWithState) => { q.setRead(db, userId, p.id, !p.read); patchResult(p.id, { read: p.read ? 0 : 1 }); }, [db, userId, patchResult]);
  const toggleStar = useCallback((p: PostWithState) => { q.setStarred(db, userId, p.id, !p.starred); patchResult(p.id, { starred: p.starred ? 0 : 1 }); }, [db, userId, patchResult]);
  const markAllRead = useCallback(() => {
    const ids = results.filter(p => !p.read).map(p => p.id);
    db.transaction(() => { for (const id of ids) q.setRead(db, userId, id, true); }).immediate();
    setResults(rs => rs.map(p => (p.read ? p : { ...p, read: 1 })));
    setConfirmMarkAll(false);
    say(`Marked ${plural(ids.length, "result")} as read`);
  }, [results, db, userId]);
  // Lingering on an unread result marks it read, when the reader has auto-read on.
  const lingerId = mode === "browse" && selectedPost && !selectedPost.read ? selectedPost.id : undefined;
  useEffect(() => {
    if (!autoReadMs || lingerId === undefined) return;
    const t = setTimeout(() => { q.setRead(db, userId, lingerId, true, { opened: false }); patchResult(lingerId, { read: 1 }); }, autoReadMs);
    return () => clearTimeout(t);
  }, [autoReadMs, lingerId, db, userId, patchResult]);

  const hints = useMemo<Hint[]>(() => {
    if (readerOpen || confirmMarkAll) return [];
    if (savingName !== null) return [{ key: "Enter", label: "save", priority: 0 }, { key: "Esc", label: "cancel", priority: 0 }];
    if (mode === "input") return [{ key: "Enter", label: "search", priority: 1 }, ...(suggest(query, suggestCtx) ? [{ key: "Tab", label: "complete", priority: 2 }] : []), { key: "Esc", label: "back", priority: 0 }];
    if (!focusMode && activePane === "article") return [{ key: "j/k", label: "scroll", priority: 1 }, { key: "h/l", label: "panes", priority: 1 }, { key: "^d/^u", label: "½ page", priority: 7 }, { key: "g/G", label: "top/end", priority: 7 }, { key: "Space/b", label: "page", priority: 8 }, { key: "Esc/u", label: "back", priority: 0 }];
    return [{ key: "j/k", label: "move", priority: 1 }, { key: "Enter", label: "read", priority: 1 }, { key: "m", label: "read/unread", priority: 2 }, { key: "s", label: "star", priority: 3 }, { key: "y", label: "copy link", priority: 4 }, { key: "/", label: "new search", priority: 2 }, { key: "M", label: "mark all", priority: 5 }, { key: "S", label: "save", priority: 3 }, ...(focusMode ? [] : [{ key: "h/l", label: "panes", priority: 4 }]), { key: "^d/^u", label: "½ page", priority: 7 }, { key: "g/G", label: "top/end", priority: 7 }, { key: "Space/b", label: "page", priority: 8 }, { key: "Esc/u", label: "back", priority: 0 }];
  }, [readerOpen, mode, focusMode, activePane, query, suggestCtx, savingName, confirmMarkAll]);
  useChrome({ breadcrumbs: savedName ? ["Saved", savedName] : ["Search"], hints });

  // Whose results these are, so the focus reader can fetch a whole article for them (f).
  const reader = useMemo(() => ({ userId, ctx }), [userId, ctx]);
  useInput((input, key) => {
    if (readerOpen || confirmMarkAll) return;   // the FocusReader or the dialog owns the keys
    if (savingName !== null) {
      if (key.escape) { setSavingName(null); return; }
      if (key.return) {
        const name = savingName.trim();
        if (!name) return;
        if (savedRoom(db, userId, ctx, name) === 0) { setSavingName(null); say(LIMIT_MESSAGES.saved, 7000); return; }
        q.saveFilter(db, userId, name, query, "search");
        setSavingName(null);
        say(`Saved "${name}": on the Home strip and in Settings → Saved searches`);
        return;
      }
      const r = editLine({ value: savingName, cursor: savingCursor ?? savingName.length }, input, key, { max: 60 });
      if (r.handled) { setSavingName(r.value); setSavingCursor(r.cursor); }
      return;
    }
    if (mode === "input") {
      if (key.tab) {
        const next = complete(query, suggestCtx);
        if (next !== query) setQuery(next);   // the field puts its cursor at the end of a value it did not type
        return;
      }
      if (key.escape) {
        if (results.length > 0) {
          // Go back to browsing results
          setMode("browse");
        } else {
          onBack();
        }
      }
      return;
    }

    // Browse mode
    if (isBack(input, key)) { onBack(); return; }

    // "/" to start a new search
    if (input === "/" && activePane === "list") {
      setMode("input");
      return;
    }
    if (input === "y" && selectedPost?.link) {
      // OSC 52: copy to the local clipboard through the terminal (works over SSH).
      stdout?.write(`\x1b]52;c;${Buffer.from(selectedPost.link).toString("base64")}\x07`);
      say("Copied link to clipboard", 3000);
      return;
    }
    if (activePane === "list" && selectedPost) {
      if (input === "m") { toggleRead(selectedPost); return; }
      if (input === "s") { toggleStar(selectedPost); return; }
    }
    if (input === "M" && activePane === "list") {
      if (results.some(p => !p.read)) setConfirmMarkAll(true); else say("Nothing unread here", 3000);
      return;
    }
    if (input === "S" && activePane === "list" && query.trim()) {
      if (savedRoom(db, userId, ctx) === 0) say(LIMIT_MESSAGES.saved, 7000); else setSavingName("");
      return;
    }

    const pageSize = listVisibleCount;
    const halfPage = Math.max(1, Math.floor(pageSize / 2));

    if (activePane === "list") {
      if (input === "j" || key.downArrow) selectPost(Math.min(selectedIndex + 1, results.length - 1));
      if (input === "k" || key.upArrow) selectPost(Math.max(selectedIndex - 1, 0));
      if (isHalfDown(input, key)) selectPost(Math.min(selectedIndex + halfPage, results.length - 1));
      if (isHalfUp(input, key)) selectPost(Math.max(selectedIndex - halfPage, 0));
      if (input === " " || key.pageDown) selectPost(Math.min(selectedIndex + pageSize, results.length - 1));
      if (input === "b" || key.pageUp) selectPost(Math.max(selectedIndex - pageSize, 0));
      if (input === "g") selectPost(0);
      if (input === "G") selectPost(results.length - 1);
      if (input === "l" || key.rightArrow || key.return || input === "o") { markOpened(selectedPost); if (focusMode) { if (selectedPost) setFocusOpen(true); } else { setActivePane("article"); onActivePaneChange?.("right"); } }
    } else {
      if (input === "h" || key.leftArrow) { setActivePane("list"); onActivePaneChange?.("left"); }
      if (input === "j" || key.downArrow) setArticleScrollOffset(o => o + 1);
      if (input === "k" || key.upArrow) setArticleScrollOffset(o => Math.max(0, o - 1));
      if (isHalfDown(input, key)) setArticleScrollOffset(o => o + halfPage);
      if (isHalfUp(input, key)) setArticleScrollOffset(o => Math.max(0, o - halfPage));
      if (input === " " || key.pageDown) setArticleScrollOffset(o => o + pageSize);
      if (input === "b" || key.pageUp) setArticleScrollOffset(o => Math.max(0, o - pageSize));
      if (input === "g") setArticleScrollOffset(0);
      if (input === "G") setArticleScrollOffset(99999);
    }
  });

  const searchInput = (
    <Box flexDirection="column" flexShrink={0}>
      <Box paddingX={1}>
        <Text bold color={mode === "input" || savingName !== null ? theme.accent : undefined}>{savingName !== null ? "Save search as: " : "Search: "}</Text>
        {savingName !== null ? (
          <LineText value={savingName} cursor={savingCursor ?? savingName.length} />
        ) : mode === "input" ? (
          <TextInput value={query} onChange={setQuery} onSubmit={doSearch} ghost={suggest(query, suggestCtx)} />
        ) : (
          <Text wrap="truncate-end">{query} <Text dimColor>· {plural(results.length, "result")}</Text></Text>
        )}
      </Box>
      {notice ? <Box paddingX={1}><Text color={theme.success} wrap="wrap">{notice}</Text></Box> : null}
      {mode === "browse" && titlesOnly ? (
        // Two lines so the notice fits the list pane without wrapping mid-sentence.
        <Box flexDirection="column">{LIMIT_MESSAGES.searchTitles.split(". ").map((part, i, all) => <Text key={i} dimColor>{i < all.length - 1 ? `${part}.` : part}</Text>)}</Box>
      ) : null}
    </Box>
  );

  const unreadCount = results.filter(p => !p.read).length;
  const markAllDialog = (
    <Box paddingX={1} paddingTop={1}>
      <Dialog title="Mark all as read" message={`Mark ${plural(unreadCount, "result")} as read?`} onConfirm={markAllRead} onCancel={() => setConfirmMarkAll(false)} />
    </Box>
  );

  // Focus mode (setting, or a narrow terminal): results alone, reader over them.
  if (focusMode) {
    if (readerOpen && selectedPost) {
      return <FocusReader db={db} posts={results} index={selectedIndex} onIndexChange={selectPost} onBack={() => setFocusOpen(false)} reader={reader} onOpen={markOpened} onToggleStar={toggleStar} onToggleRead={toggleRead} strip={{ label: savedName ?? "Search" }} width={columns} height={availableHeight} />;
    }
    return (
      <Box flexDirection="column" height={availableHeight}>
        {searchInput}
        {mode === "browse" ? (
          confirmMarkAll ? markAllDialog : <PostList posts={results} selectedIndex={selectedIndex} width={columns} height={listHeight} scrollOffset={listScrollOffset} />
        ) : (
          <FilterCheatSheet titlesOnly={!limitsFor(db, userId, ctx).fullTextSearch} />
        )}
      </Box>
    );
  }

  const dividerCol = (
    <Box flexDirection="column" width={1}>
      {Array.from({ length: availableHeight }, (_, i) => (
        <Text key={i} color={theme.rule}>│</Text>
      ))}
    </Box>
  );

  return (
    <Box height={availableHeight}>
      <Box width={listWidth} flexDirection="column" dimColor={activePane !== "list"}>
        {searchInput}
        {mode === "browse" ? (
          confirmMarkAll ? markAllDialog : <PostList posts={results} selectedIndex={selectedIndex} width={listWidth} height={listHeight} scrollOffset={listScrollOffset} />
        ) : (
          <FilterCheatSheet titlesOnly={!limitsFor(db, userId, ctx).fullTextSearch} />
        )}
      </Box>
      {dividerCol}
      <Box width={articleWidth} paddingX={1} paddingTop={1} flexDirection="column" dimColor={activePane !== "article"}>
        <ArticleView post={selectedPost} width={articleWidth - 2} height={availableHeight - 1} scrollOffset={articleScrollOffset} onClampedOffset={setArticleScrollOffset} />
      </Box>
    </Box>
  );
}
