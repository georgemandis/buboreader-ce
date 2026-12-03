import { textWidthLabel } from "../render/text-width";
import { MarkdownPage } from "./help";
import { notesMarkdown } from "../release-notes";
import React, { useState, useRef, useMemo, useEffect } from "react";
import { Box, Text, useInput, type DOMElement } from "ink";
import { useTheme } from "../theme/context";
import { Owl, readOwl } from "../components/owl";
import { settingsRows, settingsViews, activateSetting, ownOwlAllowed, accountNotes, statsNotes, aboutLines, savedSummary } from "../edition/settings";
import { limitsFor } from "../edition/limits";
import { useOwlCostume, COSTUME_CYCLE_MS } from "../edition/looks";
import { LOCAL_CONTEXT, type SessionContext } from "../edition/context";
import { OwlDesigner } from "../components/owl-designer";
import { SavedFiltersView } from "../components/saved-filters-view";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { useClickable } from "../input/mouse-context";
import { isMouseReport } from "../input/mouse";
import { Database } from "bun:sqlite";
import { LineInput as TextInput, LineText } from "../components/line-input";
import * as q from "../db/queries";
import { VERSION } from "../version";
import { getTheme } from "../theme/themes";
import { count } from "../render/number";
import type { UntitledMode } from "../render/untitled";
import type { LinkMode } from "../render/content";
import type { ReadingLayout } from "../app-settings";
import { useChrome, type Hint } from "../components/chrome";

interface SettingsScreenProps {
  db: Database;
  userId: string;
  onBack: () => void;
  /** Fetches the reader's feeds; reports progress as each one comes back and resolves with the totals. */
  onUpdate: (onProgress?: (p: UpdateProgress) => void) => Promise<UpdateSummary | void>;
  mouseEnabled?: boolean;
  onToggleMouse?: () => void;
  themeName?: string;
  onCycleTheme?: () => void;
  autoRead?: boolean;
  onToggleAutoRead?: () => void;
  linkMode?: LinkMode;
  onToggleLinkMode?: () => void;
  /** Posts without a title: the label, or the start of their text. */
  untitledMode?: UntitledMode;
  /** The cap on article text width in columns; 0 is full width. */
  textWidth?: number;
  onCycleTextWidth?: () => void;
  onToggleUntitled?: () => void;
  /** Where this session is running; handed to the edition, which may add rows and views (edition/settings.tsx). */
  ctx?: SessionContext;
  /** `?` opens Help. */
  onHelp?: () => void;
  readingLayout?: ReadingLayout;
  onToggleReadingLayout?: () => void;
  /** Email settings for the edition's feedback form (tests pass {}). */
  feedbackEnv?: Record<string, string | undefined>;
  /** Settings → Saved searches → Enter: open the filter in Posts. */
  onOpenSavedFilter?: (f: { id: number; query: string; kind?: "filter" | "search" }) => void;
  /** Open straight on a sub-view (Home's 0 opens the saved list). */
  initialView?: "menu" | "saved";
  /** Settings → Saved searches → Enter on the pinned Starred row. */
  onOpenStarred?: () => void;
  /** How long each owl stays up when a day has more than one holiday (tests shorten it). */
  owlCycleMs?: number;
}

type Row = { kind: "row"; key: string; label: string; hint?: string } | { kind: "section"; label: string };

function MenuRow({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  const ref = useRef<DOMElement>(null);
  useClickable(ref, { onClick });
  return <Box ref={ref}>{children}</Box>;
}

export interface UpdateProgress { done: number; total: number; failed: number; url: string | null; saving?: boolean }
export interface UpdateSummary { total: number; updated: number; newItems: number; failed: number; skipped: number }

export function updateSummaryLine(s: UpdateSummary | void): string {
  if (!s) return "Done.";
  if (s.total === 0) return s.skipped > 0 ? `No feeds to update right now: ${s.skipped} waiting (stalled, disabled or rate-limited).` : "No feeds to update.";
  const parts = [`${s.updated} feed${s.updated === 1 ? "" : "s"} had news`, `${s.newItems} new item${s.newItems === 1 ? "" : "s"}`];
  if (s.failed) parts.push(`${s.failed} failed`);
  if (s.skipped) parts.push(`${s.skipped} waiting (stalled, disabled or rate-limited)`);
  return `Done. ${parts.join(", ")}.`;
}

function UpdateProgressView({ progress, width }: { progress: UpdateProgress | null; width: number }) {
  const theme = useTheme();
  if (!progress) return <Text>Updating feeds…</Text>;
  const { done, total, failed, url, saving } = progress;
  const filled = total > 0 ? Math.round((done / total) * width) : 0;
  let host = "";
  try { host = url ? new URL(url).hostname : ""; } catch {}
  return (
    <Box flexDirection="column">
      <Text>Updating feeds  <Text bold>{done} of {total}</Text>{failed ? <Text color={theme.error}>  {failed} failed</Text> : null}</Text>
      <Text><Text color={theme.title}>{"█".repeat(filled)}</Text><Text dimColor>{"░".repeat(Math.max(0, width - filled))}</Text></Text>
      <Text dimColor>{saving ? "Saving…" : host || " "}</Text>
    </Box>
  );
}

export function SettingsScreen({ db, userId, onBack, onUpdate, initialView, textWidth = 0, onCycleTextWidth, mouseEnabled = false, onToggleMouse, themeName = "bubo", onCycleTheme, autoRead = false, onToggleAutoRead, linkMode = "urls", onToggleLinkMode, untitledMode = "label", onToggleUntitled, ctx = LOCAL_CONTEXT, onHelp, feedbackEnv, readingLayout = "panes", onToggleReadingLayout, onOpenSavedFilter, onOpenStarred, owlCycleMs = COSTUME_CYCLE_MS }: SettingsScreenProps) {
  const [selectedKey, setSelectedKey] = useState("layout");  // the cursor follows a row, not an index, so rows that appear or vanish do not move it
  const [view, setView] = useState<"menu" | "stats" | "about" | "updating" | "name" | "saved" | "owl" | "whatsnew" | `extra:${string}`>(initialView ?? "menu");   // extra:<key> is a view the edition supplies
  const [owl, setOwl] = useState(() => readOwl(db, userId));
  // Some days the edition dresses the owl up; the reader's saved choice is untouched.
  const { costume: holiday, rows: owlRows } = useOwlCostume(owlCycleMs);
  const [nameDraft, setNameDraft] = useState("");
  const [nameKey, setNameKey] = useState(0);
  const displayName = useMemo(() => q.getDisplayName(db, userId), [db, userId, nameKey]);
  const [extraTick, setExtraTick] = useState(0);   // a row the edition changed in place
  const [said, setSaid] = useState<string | null>(null);   // a line one of the edition's views left on its way back (what it saved)
  const [updateStatus, setUpdateStatus] = useState("");
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const { columns, rows: termRows } = useTerminalSize();
  const theme = useTheme();
  // The edition's rows, read again whenever the menu comes back (a payment, a redeemed code).
  const extraRows = useMemo(() => settingsRows(db, userId, ctx), [db, userId, ctx, view, extraTick]);
  const limits = useMemo(() => limitsFor(db, userId, ctx), [db, userId, ctx, view]);
  const ownOwl = useMemo(() => ownOwlAllowed(db, userId, ctx), [db, userId, ctx, view]);
  const savedCount = useMemo(() => q.listSavedFilters(db, userId).length, [db, userId, view]);
  const savedNote = useMemo(() => savedSummary(db, userId, ctx), [db, userId, ctx, view]);
  // Sections the edition adds whole (Experimental, on the hosted service): each label once, its rows under it.
  const editionSections: Row[] = [...new Set(extraRows.filter(x => x.section).map(x => x.section!))].flatMap(label => [
    { kind: "section" as const, label },
    ...extraRows.filter(x => x.section === label).map(e => ({ kind: "row" as const, key: e.key, label: e.label, hint: e.hint })),
  ]);
  // Sections (dim labels the cursor skips) and rows: `Label: value`, each with a one-line hint.
  const ownRows: Row[] = [
    { kind: "section", label: "Reading" },
    { kind: "row", key: "layout", label: `Layout: ${readingLayout === "focus" ? "focus" : "two panes"}`, hint: "Enter switches. Narrow terminals always use focus." },
    { kind: "row", key: "autoread", label: `Auto-read after 5 s: ${autoRead ? "on" : "off"}`, hint: "Marks a post read after lingering on it." },
    { kind: "row", key: "links", label: `Links: ${linkMode === "clickable" ? "clickable (URLs hidden)" : "show URLs"}`, hint: "Clickable links need a terminal that supports them." },
    { kind: "row", key: "mouse", label: `Mouse: ${mouseEnabled ? "on" : "off"}`, hint: "Click and scroll in the reader; hold Shift to select text, ⌘ and Shift to open links." },
    { kind: "row", key: "saved", label: `Saved searches: ${savedCount}${savedNote}`, hint: "Searches saved with S from Posts or Search. Enter to open, reorder, remove or publish them." },
    { kind: "section", label: "Appearance" },
    { kind: "row", key: "theme", label: `Theme: ${getTheme(themeName).label}`, hint: "Enter cycles through the themes." },
    ...(ownOwl ? [{ kind: "row" as const, key: "owl", label: "Owl: design your own", hint: holiday ? "Design your own owl. Today's holiday owl is visiting; yours is back after the holiday." : "Ears, eyes, a prop, colors and a quip for the owl on this page." }] : []),
    { kind: "row", key: "untitled", label: `Untitled posts: ${untitledMode === "text" ? "start of the text" : "(untitled)"}`, hint: "What a post with no title shows in lists and the reader." },
    { kind: "row", key: "textwidth", label: `Text width: ${textWidthLabel(textWidth)}`, hint: "How wide article text runs on a wide terminal." },
    { kind: "section", label: "Account" },
    { kind: "row", key: "name", label: `Your name: ${displayName ?? "not set"}`, hint: accountNotes(ctx).nameHint },
    ...editionSections,
    { kind: "section", label: "Bubo" },
    ...(limits.updateNow ? [{ kind: "row" as const, key: "update", label: "Update feeds now", hint: "Fetches every feed right away." }] : []),
    { kind: "row", key: "stats", label: "Stats", hint: "Feeds, posts, unread and starred counts." },
    { kind: "row", key: "whatsnew", label: "What's new", hint: `Changes in v${VERSION} and before.` },
    { kind: "row", key: "about", label: "About", hint: `Bubo Reader v${VERSION}.` },
  ];
  // Each of the edition's rows follows the row it names (which may itself be one of the edition's).
  const rows: Row[] = [];
  const place = (row: Row) => { rows.push(row); if (row.kind === "row") for (const e of extraRows.filter(x => !x.section && x.after === row.key)) place({ kind: "row", key: e.key, label: e.label, hint: e.hint }); };
  ownRows.forEach(place);
  const menuItems = rows.map((r, i) => ({ ...r, i })).filter(r => r.kind === "row") as (Extract<Row, { kind: "row" }> & { i: number })[];
  const selectedPos = Math.max(0, menuItems.findIndex(r => r.key === selectedKey));
  const selectedIndex = menuItems[selectedPos]?.i ?? 1;
  const move = (dir: 1 | -1) => {
    setSaid(null);
    const next = menuItems[Math.max(0, Math.min(menuItems.length - 1, selectedPos + dir))];
    if (next) setSelectedKey(next.key);
  };

  const activate = (index: number) => {
    const row = rows[index];
    if (!row || row.kind !== "row") return;
    const item = row;
    setSaid(null);
    if (item.key === "stats") setView("stats");
    if (item.key === "about") setView("about");
    if (item.key === "whatsnew") setView("whatsnew");
    if (item.key === "mouse") onToggleMouse?.();
    if (item.key === "theme") onCycleTheme?.();
    if (item.key === "autoread") onToggleAutoRead?.();
    if (item.key === "links") onToggleLinkMode?.();
    if (item.key === "untitled") onToggleUntitled?.();
    if (item.key === "textwidth") onCycleTextWidth?.();
    if (item.key === "layout") onToggleReadingLayout?.();
    if (extraRows.some(e => e.key === item.key)) {
      if (settingsViews[item.key]) setView(`extra:${item.key}`);
      else if (activateSetting(item.key, db, userId, ctx)) setExtraTick(t => t + 1);
      return;
    }
    if (item.key === "name") { setNameDraft(displayName ?? ""); setView("name"); }
    if (item.key === "saved") setView("saved");
    if (item.key === "owl") setView("owl");
    if (item.key === "update") {
      setView("updating"); setUpdateStatus(""); setProgress(null);
      onUpdate(p => setProgress(p)).then(summary => {
        setUpdateStatus(updateSummaryLine(summary));
        setTimeout(() => setView("menu"), summary && summary.total > 0 ? 3500 : 1800);
      }).catch((e: unknown) => {
        // A failed update is a line on this screen, never a crash of the session.
        setUpdateStatus(`Update failed: ${e instanceof Error ? e.message : String(e)}`);
        setTimeout(() => setView("menu"), 4000);
      });
    }
  };

  const extraView = view.startsWith("extra:") ? view.slice(6) : null;
  const ownTitles: Record<string, string | null> = { menu: null, stats: "Stats", about: "About", whatsnew: "What's new", updating: "Update", name: "Your name", saved: "Saved searches", owl: "Owl" };
  const subTitle = extraView ? extraRows.find(e => e.key === extraView)?.title ?? null : ownTitles[view] ?? null;
  const hints = useMemo<Hint[]>(() => {
    const esc = { key: "Esc/u", label: "back", priority: 0 };
    if (view === "menu") return [{ key: "j/k", label: "move", priority: 1 }, { key: "Enter", label: "open", priority: 1 }, { key: "?", label: "help", priority: 4 }, esc];
    if (view === "name") return [{ key: "Enter", label: "save", priority: 1 }, { key: "Esc", label: "cancel", priority: 0 }];
    if (view === "stats" || view === "about" || view === "updating") return [esc];
    return [];   // the other views publish their own
  }, [view]);
  useChrome({ breadcrumbs: subTitle ? ["Settings", subTitle] : ["Settings"], // Those views publish their own hints. Leaving ours out (not an empty list) lets theirs stand whichever mounts first:
    // opened straight on a sub-view (Home's 0), an empty list here used to blank the footer.
    ...(extraView || view === "saved" || view === "owl" || view === "whatsnew" ? {} : { hints }) });

  useInput((input, key) => {
    if (isMouseReport(input)) return;
    if (key.escape || (input === "u" && !key.ctrl && view !== "name")) {   // u goes back too, except while typing a name
      if (extraView || view === "saved" || view === "owl" || view === "whatsnew") return;   // those views own Esc
      if (view !== "menu") { setView("menu"); return; }
      onBack();
      return;
    }
    if (view === "name") return;                          // TextInput owns the keys; Esc handled above
    if (view === "menu") {
      if (input === "?") { onHelp?.(); return; }
      if (input === "j" || key.downArrow) move(1);
      if (input === "k" || key.upArrow) move(-1);
      if (key.return) activate(selectedIndex);
    }
  });

  if (view === "updating") {
    return (
      <Box paddingX={2}>
        {updateStatus ? <Text>{updateStatus}</Text> : <UpdateProgressView progress={progress} width={Math.max(20, Math.min(60, columns - 8))} />}
      </Box>
    );
  }

  if (view === "stats") {
    const stats = q.getUserStats(db, userId);
    const notes = statsNotes(db, userId, ctx);
    const memberSince = (db.query("SELECT COALESCE(member_since, created_at) AS since FROM users WHERE id = ?").get(userId) as { since: string | null } | null)?.since ?? null;
    return (
      <Box flexDirection="column" paddingX={2}>
        <Text>Feeds: {count(stats.feedCount)}</Text>
        <Text>Posts: {count(stats.postCount)}</Text>
        <Text>Unread: {count(stats.unreadCount)}</Text>
        <Text>Starred: {count(stats.starredCount)}</Text>
        {memberSince ? <Text>Member since: {memberSince.slice(0, 10)}</Text> : null}
        {notes.length ? (
          <Box flexDirection="column" marginTop={1}>
            {notes.map((line, i) => <Text key={i} dimColor={i > 0}>{line}</Text>)}
          </Box>
        ) : null}
      </Box>
    );
  }

  if (view === "name") {
    return (
      <Box flexDirection="column" paddingX={2}>
        <Text dimColor>{accountNotes(ctx).nameField}</Text>
        <Box marginTop={1}><Text>Name: </Text><TextInput value={nameDraft} onChange={setNameDraft} onSubmit={v => { q.setDisplayName(db, userId, v); setNameKey(k => k + 1); setView("menu"); }} /></Box>
      </Box>
    );
  }

  if (view === "saved") {
    return <SavedFiltersView db={db} userId={userId} ctx={ctx} onOpen={f => onOpenSavedFilter?.(f)} onOpenStarred={onOpenStarred} onBack={() => (initialView === "saved" ? onBack() : setView("menu"))} />;
  }

  if (extraView && settingsViews[extraView]) {
    return settingsViews[extraView]!({ db, userId, ctx, onBack: line => { setSaid(line ?? null); setView("menu"); }, env: feedbackEnv });
  }

  if (view === "owl") {
    return <OwlDesigner db={db} userId={userId} onBack={() => { setOwl(readOwl(db, userId)); setView("menu"); }} />;
  }

  if (view === "whatsnew") {
    return <MarkdownPage markdown={notesMarkdown()} breadcrumbs={["Settings", "What's new"]} onBack={() => setView("menu")} />;
  }
  if (view === "about") {
    return (
      <Box flexDirection="column" paddingX={2}>
        <Text bold>Bubo Reader v{VERSION}</Text>
        <Text>An irrationally minimal RSS reader for the terminal.</Text>
        <Text>By George Mandis, Less Software</Text>
        {aboutLines(ctx).map((line, i) => <Text key={i}>{line}</Text>)}
      </Box>
    );
  }

  // Decorative owl left of the menu when there is room (spec: >= 70 columns).
  const owlKind = ownOwl ? owl : "plain";
  const selectedRow = rows[selectedIndex];
  // Short terminals: no blank line between sections, and a window of rows that keeps the cursor visible.
  const roomy = termRows >= 30;
  const lineOf = (i: number) => (roomy && i > 0 && rows[i].kind === "section" ? 2 : 1);
  const visibleRows = Math.max(3, termRows - 4 - 2);
  let start = 0;
  if (rows.reduce((n, _, i) => n + lineOf(i), 0) > visibleRows) {
    // Walk the window down until the selected row fits.
    const height = (from: number, to: number) => { let n = 0; for (let i = from; i < to; i++) n += lineOf(i); return n; };
    while (height(start, selectedIndex + 1) > visibleRows) start++;
  }
  let end = start, used = 0;
  while (end < rows.length && used + lineOf(end) <= visibleRows) { used += lineOf(end); end++; }
  const shown = rows.slice(start, end);
  return (
    <Box paddingX={2}>
      {columns >= 70 && (!holiday || termRows - 4 >= owlRows) ? <Box width={14} flexShrink={0}><Owl kind={owlKind} holiday={holiday} /></Box> : null}
      <Box flexDirection="column" flexGrow={1}>
        {shown.map((row, j) => { const i = start + j; return row.kind === "section" ? (
          <Text key={`s-${row.label}`} dimColor>{lineOf(i) === 2 && j > 0 ? "\n" : ""}  {row.label}</Text>
        ) : (
          <MenuRow key={row.key} onClick={() => { setSelectedKey(row.key); activate(i); }}>
            <Text inverse={i === selectedIndex}>
              {i === selectedIndex ? "   > " : "     "}{row.label}
            </Text>
          </MenuRow>
        ); })}
        <Box marginTop={1}>
          <Text dimColor>{selectedRow?.kind === "row" ? selectedRow.hint ?? " " : " "}</Text>
        </Box>
        {said ? <Text color={theme.success}>{said}</Text> : null}
      </Box>
    </Box>
  );
}
