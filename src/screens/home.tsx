import React, { useEffect, useMemo, useRef, useState } from "react";
import { useUntitledMode } from "../render/untitled";
import { Box, Text, useInput, type DOMElement } from "ink";
import { Database } from "bun:sqlite";
import { useTheme } from "../theme/context";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { useClickable } from "../input/mouse-context";
import { isMouseReport } from "../input/mouse";
import { useChrome } from "../components/chrome";
import { PostsScreen } from "./posts";
import { homeSummary, summaryLine, feedsDelta, newSince } from "../home/summary";
import { homeEntries, homeNews } from "../edition/shell";
import type { SessionContext } from "../edition/context";
import { relativeAge } from "../render/dates";
import { plural } from "../render/plural";
import { getUserStats, getSavedFilterCounts, listSavedFilters, savedSearchUnread } from "../db/queries";
import { runtime } from "../runtime";
import type { Screen, HomeSelection } from "./screen";

// Home: the newest unread posts, readable and markable in place (the Posts
// list in its focus layout), under a strip of screens on uppercase hotkeys
// that no list key uses, and over two status lines.
export interface SavedFilterEntry { id: number; name: string; query: string; kind: "filter" | "search"; unreadCount: number }
export interface HomeProps {
  db: Database;
  userId: string;
  ctx: SessionContext;
  lastTuiAt: string | null;
  notice?: string;
  selection: HomeSelection;
  onSelectionChange: (s: HomeSelection) => void;
  onCurrentPost?: (id: number | null) => void;
  /** After a drained deploy: the post to show first (App seeds the cursor onto it once). */
  resumePostId?: number | null;
  onNavigate: (screen: Screen) => void;
  onOpenSavedFilter: (f: { id: number; query: string; kind?: "filter" | "search" }) => void;
  /** 0: the whole saved list (Settings → Saved searches), for when there are more than the strip shows. */
  onOpenSavedList?: () => void;
  onQuit: () => void;
  autoReadMs: number;
}

const STATUS_MIN_ROWS = 30;
const MAX_STRIP_FILTERS = 9;

interface StripItem { key: string; label: string; count?: number; go: () => void }

function StripEntry({ item, accent, compact }: { item: StripItem; accent?: string; compact: boolean }) {
  const ref = useRef<DOMElement>(null);
  useClickable(ref, { onClick: item.go });
  return (
    <Box ref={ref} marginRight={3} flexShrink={0}>
      <Text><Text bold color={accent}>{item.key}</Text>{compact ? null : <Text dimColor> {item.label}{item.count !== undefined ? ` ${item.count}` : ""}</Text>}</Text>
    </Box>
  );
}

export function HomeScreen({ db, userId, ctx, lastTuiAt, notice, selection, onSelectionChange, onCurrentPost, resumePostId, onNavigate, onOpenSavedFilter, onOpenSavedList, onQuit, autoReadMs }: HomeProps) {
  const theme = useTheme();
  const untitledMode = useUntitledMode();
  const { columns, rows } = useTerminalSize();
  const [state, setState] = useState({ reader: false, capturing: false });
  const [tick, setTick] = useState(0);

  const summary = useMemo(() => homeSummary(db, userId), [db, userId, tick]);
  const fresh = useMemo(() => newSince(db, userId, lastTuiAt), [db, userId, lastTuiAt, tick]);
  const delta = useMemo(() => feedsDelta(db, userId), [db, userId, tick]);
  // What the edition adds: entries on the strip and lines of news above the feeds line.
  const extraEntries = useMemo(() => homeEntries(db, userId, ctx), [db, userId, ctx, tick]);
  const extraNews = useMemo(() => homeNews(db, userId, ctx, untitledMode), [db, userId, ctx, untitledMode, tick]);
  const readCount = useMemo(() => { const s = getUserStats(db, userId); return s.postCount - s.unreadCount; }, [db, userId, tick]);
  // Saved searches and their unread counts (a full unread-list query): once per mount and per change, not per keystroke.
  // In a session host each count is a search run on a thread other readers
  // share, so Home paints first and fills the counts in one per turn.
  const [lateCounts, setLateCounts] = useState<Map<number, number>>(() => new Map());
  useEffect(() => {
    if (!runtime.hostMode) return;
    let canceled = false;
    const list = listSavedFilters(db, userId);
    const counts = new Map<number, number>();
    const step = (i: number) => {
      if (canceled) return;
      if (i >= list.length) { setLateCounts(counts); return; }
      counts.set(list[i]!.id, savedSearchUnread(db, userId, list[i]!));
      setTimeout(() => step(i + 1), 0);
    };
    const t = setTimeout(() => step(0), 0);
    return () => { canceled = true; clearTimeout(t); };
  }, [db, userId, tick]);
  const savedFilters = useMemo<SavedFilterEntry[]>(() => {
    const counts = runtime.hostMode ? lateCounts : new Map(getSavedFilterCounts(db, userId).map(c => [c.id, c.unreadCount]));
    return listSavedFilters(db, userId).map(f => ({ ...f, unreadCount: counts.get(f.id) ?? 0 }));
  }, [db, userId, tick, lateCounts]);

  useChrome({ breadcrumbs: [], summary: summaryLine(summary) });

  // The strip: screens, then up to nine saved searches, then +N.
  const own: StripItem[] = [
    { key: "P", label: "Posts", go: () => onNavigate("posts") },
    { key: "T", label: "Starred", go: () => onNavigate("starred") },
    { key: "F", label: "Feeds", go: () => onNavigate("feeds") },
    { key: "S", label: "Search", go: () => onNavigate("search") },
    { key: ",", label: "Settings", go: () => onNavigate("settings") },
    { key: "?", label: "Help", go: () => onNavigate("help") },
  ];
  // Each of the edition's entries follows the one it names.
  const screens: StripItem[] = own.flatMap(item => [item, ...extraEntries.filter(e => e.after === item.key).map(e => ({ key: e.key, label: e.label, go: () => onNavigate(e.screen) }))]);
  // Saved searches fill the rest of the row, nine at most, whole items only; the rest is "+N".
  // When the screens alone would not leave room for "+N", the strip goes compact: keys only.
  // The last entry is the key that opens the whole list: "0 +N" when some do not fit, "0 all saved" when all do (a bare "0" when compact).
  const ALL_SAVED = " all saved";
  const plusWidth = (n: number, compact = false) => (n > 0 ? 2 + 1 + String(n).length + 1 : savedFilters.length > 0 ? 1 + (compact ? 0 : ALL_SAVED.length) + 1 : 0);
  const itemWidth = (it: StripItem, compact: boolean) => it.key.length + (compact ? 0 : 1 + it.label.length + (it.count !== undefined ? 1 + String(it.count).length : 0)) + 3;
  const screensWidth = (compact: boolean) => screens.reduce((w, it) => w + itemWidth(it, compact), 0);
  const compact = screensWidth(false) + plusWidth(savedFilters.length) > columns - 2;
  let used = screensWidth(compact);
  const shownFilters: SavedFilterEntry[] = [];
  for (const f of savedFilters.slice(0, MAX_STRIP_FILTERS)) {
    const it: StripItem = { key: String(shownFilters.length + 1), label: f.name, count: f.unreadCount, go: () => {} };
    const rest = savedFilters.length - shownFilters.length - 1;
    if (used + itemWidth(it, compact) + plusWidth(rest, compact) > columns - 2) break;
    used += itemWidth(it, compact); shownFilters.push(f);
  }
  const filterItems: StripItem[] = shownFilters.map((f, i) => ({ key: String(i + 1), label: f.name, count: f.unreadCount, go: () => onOpenSavedFilter({ id: f.id, query: f.query, kind: f.kind }) }));
  const overflow = savedFilters.length - shownFilters.length;

  useInput((input, key) => {
    if (isMouseReport(input) || state.capturing) return;
    if (input === "q") { onQuit(); return; }
    const hit = screens.find(s => s.key === input);
    if (hit) { hit.go(); return; }
    if (/^[1-9]$/.test(input)) { const f = shownFilters[Number(input) - 1]; if (f) onOpenSavedFilter({ id: f.id, query: f.query, kind: f.kind }); }
    if (input === "0" && savedFilters.length > 0) onOpenSavedList?.();
  });

  const showStatus = rows >= STATUS_MIN_ROWS && !state.reader;
  const feedsParts = [
    ...delta.failing.map(f => `! ${f.title} (${f.error})`),
    ...(delta.added.length ? [`+ ${delta.added.join(", ")} added this week`] : []),
  ];
  const feedsLine = feedsParts.length ? `Feeds           ${feedsParts.join("   ")}` : null;
  const statusLines = showStatus ? [...extraNews, feedsLine].filter((l): l is string => !!l) : [];
  const newestLine = notice ?? (lastTuiAt ? `Newest · ${fresh} since last visit (${relativeAge(lastTuiAt) || "just now"} ago)` : "Newest");
  const reserve = state.reader ? 0 : 2 + statusLines.length;
  const cut = (s: string) => { const c = Array.from(s); const w = columns - 2; return c.length > w ? c.slice(0, w - 1).join("") + "…" : s; };

  return (
    <Box flexDirection="column">
      {!state.reader ? (
        <>
          <Box paddingX={1} height={1} overflowX="hidden">
            {screens.map(item => <StripEntry key={item.key} item={item} accent={theme.accent} compact={compact} />)}
            {filterItems.map(item => <StripEntry key={`f${item.key}`} item={item} accent={theme.accent} compact={compact} />)}
            {/* 0 opens the whole list (reorder, remove, publish): shown whenever there is one, with +N when some do not fit. */}
            {savedFilters.length > 0 ? <Text><Text color={theme.accent} bold>0</Text><Text dimColor>{overflow > 0 ? ` +${overflow}` : compact ? "" : ALL_SAVED}</Text></Text> : null}
          </Box>
          <Box paddingX={1} height={1}><Text dimColor>{cut(newestLine)}</Text></Box>
        </>
      ) : null}
      <PostsScreen
        db={db} userId={userId} ctx={ctx} filter="unread" home reserveRows={reserve} autoReadMs={autoReadMs}
        emptyMessage={`Nothing new. ${plural(readCount, "read post")} in Posts.`}
        initialSelection={selection} onSelectionChange={onSelectionChange} onCurrentPost={onCurrentPost} pinPostId={resumePostId ?? undefined}
        onHomeState={s => { setState(prev => (prev.reader === s.reader && prev.capturing === s.capturing ? prev : s)); }}
        onChanged={() => setTick(t => t + 1)}
        onBack={() => {}}
      />
      {statusLines.map((l, i) => <Box key={i} paddingX={1} height={1}><Text dimColor>{cut(l)}</Text></Box>)}
    </Box>
  );
}
