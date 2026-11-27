import React, { useMemo, useState } from "react";
import { Box, Text, useInput } from "ink";
import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { useTheme } from "../theme/context";
import { isMouseReport } from "../input/mouse";
import { Dialog } from "./dialog";
import { useChrome } from "./chrome";
import { STARRED_NAME, STARRED_QUERY } from "../search/starred";
import { useSavedSharing } from "../edition/settings";
import { LOCAL_CONTEXT, type SessionContext } from "../edition/context";
import { isBack } from "../input/keys";

interface Props {
  db: Database;
  userId: string;
  ctx?: SessionContext;
  onOpen: (f: { id: number; query: string; kind?: "filter" | "search" }) => void;
  onOpenStarred?: () => void;
  onBack: () => void;
  onPublishedChange?: () => void;
}

export type FilterRow =
  | { kind: "starred"; name: string; query: string; count: number }
  | { kind: "saved"; id: number; name: string; query: string; count: number; saved: "filter" | "search" };

export const NO_SAVED_FILTERS = "Nothing saved yet. Press S on a / filter in Posts, or on a search's results.";

// Settings → Saved searches: the pinned Starred view, then the filters saved
// from Posts with their unread counts. Enter opens one; x deletes a saved
// filter after a dialog; the edition may add a way to share one (edition/settings.tsx).
export function SavedFiltersView({ db, userId, ctx = LOCAL_CONTEXT, onOpen, onOpenStarred, onBack, onPublishedChange }: Props) {
  const theme = useTheme();
  const [selected, setSelected] = useState(0);
  const [tick, setTick] = useState(0);
  const [confirm, setConfirm] = useState<{ id: number; name: string } | null>(null);
  const [panel, setPanel] = useState<React.ReactElement | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const rows = useMemo<FilterRow[]>(() => {
    const counts = new Map(q.getSavedFilterCounts(db, userId).map(c => [c.id, c.unreadCount]));
    const starred: FilterRow = { kind: "starred", name: STARRED_NAME, query: STARRED_QUERY, count: q.getUserStats(db, userId).starredCount };
    return [starred, ...q.listSavedFilters(db, userId).map(f => ({ kind: "saved" as const, id: f.id, name: f.name, query: f.query, count: counts.get(f.id) ?? 0, saved: f.kind }))];
  }, [db, userId, tick]);
  const sharing = useSavedSharing(db, userId, ctx, `${tick}:${panel ? 1 : 0}`);
  const index = Math.min(selected, rows.length - 1);
  const label = (r: FilterRow) => `${r.name}${sharing.suffix(r.kind === "saved" ? r.id : null)}`;
  const nameW = Math.max(12, ...rows.map(r => label(r).length));

  useChrome({ hints: confirm || panel ? [] : [{ key: "j/k", label: "move", priority: 1 }, { key: "Enter", label: "open", priority: 1 }, { key: "J/K", label: "reorder", priority: 3 }, ...(sharing.hint ? [sharing.hint] : []), { key: "x", label: "remove", priority: 2 }, { key: "Esc/u", label: "back", priority: 0 }] });

  const refresh = () => { setTick(t => t + 1); onPublishedChange?.(); };

  useInput((input, key) => {
    if (isMouseReport(input) || confirm || panel) return;      // the Dialog or the panel owns the keys
    if (isBack(input, key)) { onBack(); return; }
    setNotice(null);
    // K and J move a saved item up or down; the first nine are Home's 1 to 9. Starred stays pinned on top.
    if ((input === "K" || input === "J") && rows[index]?.kind === "saved") {
      const row = rows[index] as Extract<FilterRow, { kind: "saved" }>;
      const delta = input === "K" ? -1 : 1;
      if (q.moveSaved(db, userId, row.id, delta)) { setSelected(index + delta); refresh(); }
      return;
    }
    if (input === "j" || key.downArrow) setSelected(i => Math.min(i + 1, rows.length - 1));
    if (input === "k" || key.upArrow) setSelected(i => Math.max(i - 1, 0));
    const r = rows[index];
    if (!r) return;
    if (key.return) { if (r.kind === "starred") onOpenStarred?.(); else onOpen({ id: r.id, query: r.query, kind: r.saved }); }
    if (input === "x" && r.kind === "saved") setConfirm({ id: r.id, name: r.name });
    if (sharing.hint && input === sharing.hint.key) {
      const opened = sharing.open({ savedId: r.kind === "saved" ? r.id : null, name: r.name, query: r.query }, () => { setPanel(null); refresh(); }, refresh);
      if ("notice" in opened) { setNotice(opened.notice); return; }
      setPanel(opened.panel);
    }
  });

  if (panel) return panel;

  const remove = (c: { id: number }) => {
    sharing.beforeDelete(c.id);
    q.deleteSavedFilter(db, userId, c.id);
    setConfirm(null); setSelected(0); refresh();
  };

  return (
    <Box flexDirection="column" paddingX={2}>
      {confirm ? (
        <Box marginBottom={1}>
          <Dialog title="Delete saved search" message={`Delete saved search "${confirm.name}"?${sharing.deleteWarning(confirm.id)}`} onConfirm={() => remove(confirm)} onCancel={() => setConfirm(null)} />
        </Box>
      ) : null}
      {notice ? <Box marginBottom={1}><Text color={theme.success}>{notice}</Text></Box> : null}
      {rows.map((r, i) => (
        <Text key={r.kind === "saved" ? r.id : "starred"} inverse={i === index && !confirm}>
          {i === index ? " > " : "   "}<Text color={theme.accent} bold>{r.kind === "saved" && i <= 9 ? String(i) : " "}</Text> {label(r).padEnd(nameW)}  <Text color={theme.title}>{String(r.count).padStart(4)}{r.kind === "starred" ? " starred" : ""}</Text>  <Text dimColor>{r.query}</Text>
        </Text>
      ))}
      {rows.length === 1 ? <Text dimColor>{NO_SAVED_FILTERS}</Text> : null}
      {rows.length > 1 ? <Box marginTop={1}><Text dimColor>K and J move the row under the cursor, and x removes it. The first nine are 1 to 9 on Home.</Text></Box> : null}
    </Box>
  );
}
