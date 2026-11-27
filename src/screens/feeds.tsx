import { importOpml, importSummary, fetchOpml } from "../feeds/import";
import { hasCredentials, maskCredentials, authRefusal, NEEDS_PASSWORD } from "../feeds/authenticated";
import { complete, suggest } from "../search/suggest";
import { editLine } from "../input/line-edit";
import { Ghost, useSuggestContext, FEED_FIELDS, FEEDS_REMINDER } from "../components/filter-hints";
import React, { useState, useMemo, useRef, useEffect } from "react";
import { Box, Text, useInput, type DOMElement } from "ink";
import { useClickable } from "../input/mouse-context";
import { isMouseReport } from "../input/mouse";
import { useTheme } from "../theme/context";
import { useTerminalSize } from "../hooks/use-terminal-size";
import { LineInput as TextInput, LineText } from "../components/line-input";
import { Database } from "bun:sqlite";
import * as q from "../db/queries";
import { fetchFeed, discoverFeeds, type DiscoveredFeed } from "../feeds/fetcher";
import { recordFetchOutcome } from "../feeds/outcome";
import { kindLabel } from "../feeds/failure-kind";
import { feedRoom, singleRefreshWait, refreshWaitMessage, LIMIT_MESSAGES } from "../edition/limits";
import { LOCAL_CONTEXT, type SessionContext } from "../edition/context";
import { Dialog } from "../components/dialog";
import { parseFilter, matchesFilter } from "./post-filter";
import { useChrome, type Hint } from "../components/chrome";
import { relativeAge } from "../render/dates";
import { plural } from "../render/plural";
import { isBack, isHalfDown, isHalfUp } from "../input/keys";
import { isLocalFeed, IMPORTED_STARS } from "../imports/stars-place";
import { ReaderImportView } from "../components/reader-import-view";

const padCut = (s: string, n: number) => { const c = Array.from(s); return c.length > n ? c.slice(0, Math.max(0, n - 1)).join("") + "…" : s + " ".repeat(n - c.length); };

const ESC: Hint = { key: "Esc/u", label: "back", priority: 0 };
const CANCEL: Hint = { key: "Esc", label: "cancel", priority: 0 };

interface FeedsScreenProps {
  db: Database;
  userId: string;
  onBack: () => void;
  onViewFeed: (feedId: number) => void;
  /** Hosted instance: enforce the free-tier feed cap and show paused markers. */
  ctx?: SessionContext;
  /** Network functions, injectable for tests. */
  fetchers?: { fetchFeed: typeof fetchFeed; discoverFeeds: typeof discoverFeeds; fetchOpml?: typeof fetchOpml };
}

type FeedsMode = "browse" | "addUrl" | "queue" | "selectFeed" | "confirmDelete" | "edit" | "import";
type QueueItem = { url: string; status: "pending" | "working" | "ok" | "fail" | "skipped"; note: string };

/** URLs from a paste: split on newlines, spaces and commas; trimmed, deduped, `https://` added when there is no scheme. */
export function splitUrls(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/[\s,]+/)) {
    const t = raw.trim();
    if (!t) continue;
    const url = /^https?:\/\//i.test(t) ? t : `https://${t}`;
    if (!out.includes(url)) out.push(url);
  }
  return out;
}

function FeedRow({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  const ref = useRef<DOMElement>(null);
  useClickable(ref, { onClick });
  return <Box ref={ref} paddingX={1}>{children}</Box>;
}

export const NUDGE_MIN_SECONDS = 60;
export const NUDGE_PER_HOUR = 10;

const monthDay = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" }) : "?");

/** The line under the list for the selected feed: why it is stalled or disabled, or the last error, or the free-tier pause. */
export function healthLine(sub: q.SubscriptionRow | null): string {
  if (!sub) return " ";
  if (isLocalFeed(sub.url)) return "Kept from your old reader: starred posts whose feed you don't follow. Never fetched; removing it removes them.";
  if (sub.fetchState === "stalled") return `Stalled since ${monthDay(sub.stateSince)} (${kindLabel(sub.lastErrorKind)}). Probed daily. r retries now.`;
  if (sub.fetchState === "disabled") return `Disabled since ${monthDay(sub.stateSince)} after a month of failures (${kindLabel(sub.lastErrorKind)}). r retries now.`;
  if (sub.lastError) return `Last attempt failed ${relativeAge(sub.lastFetched ?? "") || "?"} ago: ${sub.lastError}`;
  if (sub.paused) return "Paused: over the free limit.";
  return " ";
}

export function FeedsScreen({ db, userId, onBack, onViewFeed, ctx = LOCAL_CONTEXT, fetchers = { fetchFeed, discoverFeeds, fetchOpml } }: FeedsScreenProps) {
  const theme = useTheme();
  const { rows, columns } = useTerminalSize();
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [mode, setMode] = useState<FeedsMode>("browse");
  const [addUrl, setAddUrl] = useState("");
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const queueDone = queue.length > 0 && queue.every(i => i.status !== "pending" && i.status !== "working");
  const [refreshKey, setRefreshKey] = useState(0);
  const [statusMessage, setStatusMessage] = useState("");
  // Esc while discovering abandons the attempt: a result from an older
  // generation changes nothing.
  const discovery = useRef(0);
  const stopAfterCurrent = useRef(false);

  // Discovery state
  const [discoveredFeeds, setDiscoveredFeeds] = useState<DiscoveredFeed[]>([]);
  const [selectedFeedIndex, setSelectedFeedIndex] = useState(0);

  // Edit state
  const [editField, setEditField] = useState<"title" | "category" | "url">("title");
  const [editTitle, setEditTitle] = useState("");
  const [editCategory, setEditCategory] = useState("");
  const [editUrl, setEditUrl] = useState("");

  // "/" quick filter over title, URL and category (same matcher as Posts).
  const [filterQuery, setFilterQuery] = useState("");
  const [filterEditing, setFilterEditing] = useState(false);
  const [filterCursor, setFilterCursor] = useState<number | null>(null);   // null: at the end
  useEffect(() => { if (!filterEditing) setFilterCursor(null); }, [filterEditing]);
  const suggestCtx = useSuggestContext(db, userId, FEED_FIELDS, refreshKey);

  // The screen sorts by title; the shared query keeps its category order for `bubo list`.
  const allSubs = useMemo(() => [...q.getUserSubscriptions(db, userId)].sort((a, b) => (a.title || a.url).localeCompare(b.title || b.url, undefined, { sensitivity: "base" }) || a.url.localeCompare(b.url)), [refreshKey]);
  const subs = useMemo(
    () => {
      if (!filterQuery.trim()) return allSubs;
      const clauses = parseFilter(filterQuery);
      return allSubs.filter(s => matchesFilter(clauses, {
        text: `${s.title || ""} ${s.url} ${s.category}`,
        fields: { title: s.title || "", url: s.url, category: s.category },
      }));
    },
    [allSubs, filterQuery]
  );
  const selectedSub = subs[selectedIndex] ?? null;
  const nudges = useRef<number[]>([]);   // timestamps of this session's retries, for the hourly allowance
  const unreadByFeed = useMemo(() => q.getUnreadCountsByFeed(db, userId), [refreshKey]);

  // One timer for the status line: an earlier message's timer must not wipe a later message.
  const statusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flash = (text: string, ms = 3000) => {
    setStatusMessage(text);
    if (statusTimer.current) clearTimeout(statusTimer.current);
    statusTimer.current = setTimeout(() => { statusTimer.current = null; setStatusMessage(""); }, ms);
  };

  // One URL: a feed URL is added directly; a site URL is searched for feed
  // links (several found → the first, with a note). Every failure, including
  // an unreachable host, is a result line, never a hang.
  const addOne = async (url: string, gen: number, single: boolean): Promise<{ status: "ok" | "fail" | "skipped"; note: string }> => {
    if (hasCredentials(url)) return { status: "fail", note: authRefusal(url) };   // before any fetch, and never showing the credentials
    if (feedRoom(db, userId, ctx) === 0) return { status: "skipped", note: LIMIT_MESSAGES.feeds };
    const store = (feedUrl: string, result: Awaited<ReturnType<typeof fetchFeed>>, extra = "") => {
      const feedId = q.addFeed(db, userId, feedUrl, result.feed!.title, result.feed!.siteUrl);
      recordFetchOutcome(db, feedId, result, "add");
      return { status: "ok" as const, note: `${result.feed!.title} (${plural(result.feed!.items.length, "item")})${extra}` };
    };
    try {
      const direct = await fetchers.fetchFeed(url);
      if (gen !== discovery.current) return { status: "skipped", note: "" };
      if (direct.feed) return store(url, direct);
      // A feed Bubo already knows that is failing right now: subscribe anyway
      // and let the attempt count as a nudge, so the state and the marker say why.
      const known = q.getFeedByUrl(db, url);
      if (known) {
        q.addFeed(db, userId, url, known.title, null);
        const outcome = recordFetchOutcome(db, known.id, direct, "add");
        return { status: "ok", note: `${known.title} (${outcome.state}, still failing: ${kindLabel(outcome.kind)})` };
      }
      if (direct.status === 401) return { status: "fail", note: `${url}: ${NEEDS_PASSWORD}` };
      // Not a feed. It may be the address of an OPML file (an export from another reader): import what it lists.
      let opml: string | null = null;
      try { opml = fetchers.fetchOpml ? await fetchers.fetchOpml(url) : null; } catch { /* not OPML: carry on and look for feeds on the page */ }
      if (gen !== discovery.current) return { status: "skipped", note: "" };
      if (opml !== null) {
        const r = await importOpml(db, userId, opml, ctx, { fetcher: u => fetchers.fetchFeed(u) });
        return { status: r.found > 0 ? "ok" : "fail", note: importSummary(r).split("\n")[0]! + (r.locked.length ? ` ${r.locked.length} password-protected left out.` : "") };
      }
      const discovered = (await fetchers.discoverFeeds(url)).filter(d => !hasCredentials(d.url));
      if (gen !== discovery.current) return { status: "skipped", note: "" };
      if (discovered.length === 0) return { status: "fail", note: `${url}: no feeds found` };
      if (discovered.length > 1 && single) { setDiscoveredFeeds(discovered); setSelectedFeedIndex(0); setMode("selectFeed"); return { status: "skipped", note: "" }; }
      const first = await fetchers.fetchFeed(discovered[0].url);
      if (gen !== discovery.current) return { status: "skipped", note: "" };
      if (!first.feed) return { status: "fail", note: `${url}: ${first.error || "could not parse the feed"}` };
      return store(discovered[0].url, first, discovered.length > 1 ? `  (+${discovered.length - 1} other feeds found)` : "");
    } catch (err) {
      return { status: "fail", note: `${url}: Could not reach it (${err instanceof Error ? err.message.split("\n")[0] : String(err)})` };
    }
  };

  // Enter on the Add form: every URL in the field, in order; one result line
  // each. Esc stops after the current one; the hosted cap stops the queue.
  const runQueue = async (urls: string[]) => {
    if (urls.length === 0) { setMode("browse"); return; }
    const gen = ++discovery.current;
    stopAfterCurrent.current = false;
    let items: QueueItem[] = urls.map(url => ({ url: maskCredentials(url), status: "pending", note: "" }));
    setQueue(items); setMode("queue");
    const update = (i: number, patch: Partial<QueueItem>) => { items = items.map((it, j) => (j === i ? { ...it, ...patch } : it)); setQueue(items); };
    const skipRest = (i: number) => { items = items.map((it, j) => (j > i ? { ...it, status: "skipped", note: "" } : it)); setQueue(items); };
    for (let i = 0; i < urls.length; i++) {
      if (gen !== discovery.current) return;
      update(i, { status: "working" });
      const r = await addOne(urls[i], gen, urls.length === 1);
      if (gen !== discovery.current) return;
      update(i, r);
      setRefreshKey(k => k + 1);
      // Esc finishes the URL in flight and stops there; the cap stops there too.
      if (stopAfterCurrent.current || (r.status === "skipped" && r.note === LIMIT_MESSAGES.feeds)) { skipRest(i); return; }
    }
  };

  // `r` on a stalled or disabled feed: one real fetch, right now, with the
  // result in place. Three refusals keep a dead host from being hammered.
  const retryFeed = async (selected: q.SubscriptionRow) => {
    const now = Date.now();
    // Read the row again: the worker or another session may have moved it since this list was drawn.
    const fresh = db.query("SELECT fetch_state AS fetchState, last_fetched AS lastFetched, backoff_until AS backoffUntil, COALESCE(host, '') AS host FROM feeds WHERE id = ?").get(selected.feedId) as Pick<q.SubscriptionRow, "fetchState" | "lastFetched" | "backoffUntil" | "host"> | null;
    const sub = { ...selected, ...(fresh ?? {}) };
    if (sub.fetchState === "live") { setRefreshKey(k => k + 1); return; }
    if (sub.lastFetched && now - Date.parse(sub.lastFetched) < NUDGE_MIN_SECONDS * 1000) { flash("Tried less than a minute ago."); return; }
    if (sub.backoffUntil && sub.backoffUntil > new Date(now).toISOString()) { flash(`${sub.host || "That host"} asked us to wait until ${sub.backoffUntil.slice(11, 16)}.`); return; }
    nudges.current = nudges.current.filter(t => now - t < 3600_000);
    if (nudges.current.length >= NUDGE_PER_HOUR) { flash("That is enough retries for now."); return; }
    nudges.current.push(now);
    setStatusMessage(`Retrying ${sub.host || sub.url}…`);
    const result = await fetchers.fetchFeed(sub.url);
    try {
      const outcome = recordFetchOutcome(db, sub.feedId, result, "nudge");
      flash(outcome.ok ? `Back. ${plural(outcome.newItems, "new item")}.` : `Still failing: ${result.error}`);
    } catch {
      flash("Busy, try again in a moment.");
    }
    setRefreshKey(k => k + 1);
  };

  // `r` on a live feed: fetch just this one, within what the reader's tier
  // allows (free: the free cadence since its last fetch; supporters and
  // self-hosted: a one-minute floor). The same allowance and the same 429
  // respect as a retry.
  const inFlight = useRef(false);
  const refreshFeed = async (selected: q.SubscriptionRow) => {
    if (inFlight.current) return;
    const now = Date.now();
    const fresh = db.query("SELECT fetch_state AS fetchState, last_fetched AS lastFetched, backoff_until AS backoffUntil, COALESCE(host, '') AS host FROM feeds WHERE id = ?").get(selected.feedId) as Pick<q.SubscriptionRow, "fetchState" | "lastFetched" | "backoffUntil" | "host"> | null;
    const sub = { ...selected, ...(fresh ?? {}) };
    if (sub.fetchState !== "live") { setRefreshKey(k => k + 1); return; }
    const wait = singleRefreshWait(db, userId, ctx, sub.lastFetched, new Date(now));
    if (wait > 0) { flash(refreshWaitMessage(db, userId, ctx, wait), 5000); return; }
    if (sub.backoffUntil && sub.backoffUntil > new Date(now).toISOString()) { flash(`${sub.host || "That host"} asked us to wait until ${sub.backoffUntil.slice(11, 16)}.`); return; }
    nudges.current = nudges.current.filter(t => now - t < 3600_000);
    if (nudges.current.length >= NUDGE_PER_HOUR) { flash("That is enough refreshes for now."); return; }
    nudges.current.push(now);
    inFlight.current = true;
    const name = sub.title || sub.host || sub.url;
    setStatusMessage(`Refreshing ${name}…`);
    try {
      const result = await fetchers.fetchFeed(sub.url);
      const outcome = recordFetchOutcome(db, sub.feedId, result, "update");
      flash(!outcome.ok ? `${name}: ${result.error}` : outcome.newItems > 0 ? `${name}: ${plural(outcome.newItems, "new item")}.` : `${name}: nothing new.`, 4000);
    } catch {
      flash("Busy, try again in a moment.");
    } finally { inFlight.current = false; }
    setRefreshKey(k => k + 1);
  };

  const hints = useMemo<Hint[]>(() => {
    if (mode === "addUrl") return [{ key: "Enter", label: "add", priority: 1 }, CANCEL];
    if (mode === "queue") return queueDone ? [{ key: "Enter", label: "back", priority: 0 }, ESC] : [{ key: "Esc", label: "stop", priority: 0 }];
    if (mode === "selectFeed") return [{ key: "j/k", label: "move", priority: 1 }, { key: "Enter", label: "add", priority: 1 }, CANCEL];
    if (mode === "edit") return [{ key: "Tab", label: "field", priority: 1 }, { key: "Enter", label: "save", priority: 1 }, CANCEL];
    if (mode === "confirmDelete") return [];
    if (filterEditing) return [{ key: "Enter", label: "keep", priority: 0 }, { key: "Tab", label: "complete", priority: 3 }, { key: "Esc", label: "clear", priority: 0 }];
    const retry: Hint[] = selectedSub ? [{ key: "r", label: selectedSub.fetchState !== "live" ? "retry" : "refresh", priority: selectedSub.fetchState !== "live" ? 2 : 5 }] : [];
    return [{ key: "j/k", label: "move", priority: 1 }, { key: "Enter", label: "open", priority: 1 }, ...retry, { key: "a", label: "add", priority: 2 }, { key: "i", label: "import", priority: 3 }, { key: "e", label: "edit", priority: 4 }, { key: "d", label: "remove", priority: 4 }, { key: "/", label: "filter", priority: 3 }, { key: "^d/^u", label: "½ page", priority: 7 }, { key: "g/G", label: "top/end", priority: 7 }, ESC];
  }, [mode, filterEditing, queueDone, selectedSub?.fetchState]);
  // The import view publishes its own hints; leaving ours out lets them stand.
  useChrome({ breadcrumbs: mode === "addUrl" || mode === "queue" || mode === "selectFeed" ? ["Feeds", "Add feed"] : mode === "edit" ? ["Feeds", "Edit feed"] : mode === "import" ? ["Feeds", "Import"] : ["Feeds"], ...(mode === "import" ? {} : { hints }) });

  useInput((input, key) => {
    if (isMouseReport(input)) return;
    if (mode === "import") return;                      // the import view owns the keys
    if (mode === "addUrl") {
      if (key.escape) setMode("browse");              // TextInput owns the rest
      return;
    }
    if (mode === "queue") {
      if (queueDone) { if (key.escape || key.return || input === "u") { setMode("browse"); setRefreshKey(k => k + 1); } }
      else if (key.escape) stopAfterCurrent.current = true;    // let the current URL finish, then show the results
      return;
    }
    if (mode === "browse") {
      if (filterEditing) {
        if (key.escape) { setFilterQuery(""); setFilterEditing(false); setSelectedIndex(0); return; }
        if (key.return) { setFilterEditing(false); return; }
        if (key.tab) { const next = complete(filterQuery, suggestCtx); if (next !== filterQuery) { setFilterQuery(next); setFilterCursor(null); setSelectedIndex(0); } return; }
        const r = editLine({ value: filterQuery, cursor: filterCursor ?? filterQuery.length }, input, key);
        if (r.handled) { if (r.value !== filterQuery) { setFilterQuery(r.value); setSelectedIndex(0); } setFilterCursor(r.cursor); }
        return;
      }
      if (input === "/") { setFilterEditing(true); return; }
      if (isBack(input, key)) {
        if (filterQuery) { setFilterQuery(""); setSelectedIndex(0); return; }
        onBack();
        return;
      }
      if (input === "j" || key.downArrow) setSelectedIndex(i => Math.min(i + 1, subs.length - 1));
      if (input === "k" || key.upArrow) setSelectedIndex(i => Math.max(i - 1, 0));
      if (input === "g") setSelectedIndex(0);
      if (input === "G") setSelectedIndex(Math.max(0, subs.length - 1));
      // Half a page, as in every other list (the list shows about rows - 8 feeds).
      const half = Math.max(1, Math.floor((rows - 8) / 2));
      if (isHalfDown(input, key)) { setSelectedIndex(i => Math.min(i + half, Math.max(0, subs.length - 1))); return; }
      if (isHalfUp(input, key)) { setSelectedIndex(i => Math.max(i - half, 0)); return; }
      if ((input === "r" || input === "e") && selectedSub && isLocalFeed(selectedSub.url)) { flash(`${IMPORTED_STARS} is kept here: nothing to fetch or edit.`); return; }
      if (input === "r" && selectedSub) { void (selectedSub.fetchState === "live" ? refreshFeed(selectedSub) : retryFeed(selectedSub)); return; }
      if (input === "i") { setMode("import"); return; }
      if (input === "a") {
        if (feedRoom(db, userId, ctx) === 0) {
          flash(LIMIT_MESSAGES.feeds);
          return;
        }
        setAddUrl(""); setMode("addUrl");
      }
      if (input === "d" && selectedSub) setMode("confirmDelete");
      if (input === "e" && selectedSub) {
        setEditTitle(selectedSub.title || "");
        setEditCategory(selectedSub.category);
        setEditUrl(selectedSub.url);
        setEditField("title");
        setMode("edit");
      }
      if ((key.return || input === "o") && selectedSub) onViewFeed(selectedSub.feedId);
    } else if (mode === "selectFeed") {
      if (key.escape) { setMode("addUrl"); return; }
      if (input === "j" || key.downArrow) setSelectedFeedIndex(i => Math.min(i + 1, discoveredFeeds.length - 1));
      if (input === "k" || key.upArrow) setSelectedFeedIndex(i => Math.max(i - 1, 0));
      if (key.return) {
        const selected = discoveredFeeds[selectedFeedIndex];
        if (selected) void runQueue([selected.url]);
      }
    } else if (mode === "edit") {
      if (key.escape) { setMode("browse"); return; }
      if (key.tab) {
        setEditField(f => f === "title" ? "category" : f === "category" ? "url" : "title");
      }
    }
  });

  // Add URL mode
  if (mode === "import") {
    return <ReaderImportView db={db} userId={userId} ctx={ctx} fetcher={u => fetchers.fetchFeed(u)} onDone={() => { setMode("browse"); setRefreshKey(k => k + 1); }} />;
  }

  if (mode === "addUrl") {
    return (
      <Box flexDirection="column" paddingX={2}>
        <Box>
          <Text>URL: </Text>
          <TextInput value={addUrl} onChange={setAddUrl} onSubmit={v => void runQueue(splitUrls(v))} />
        </Box>
        <Text dimColor>A feed URL or a website; paste several, separated by spaces, commas or lines.</Text>
      </Box>
    );
  }

  // The add queue: one line per URL.
  if (mode === "queue") {
    const mark: Record<QueueItem["status"], string> = { pending: "·", working: "…", ok: "✓", fail: "✗", skipped: "–" };
    // A long batch shows its latest lines; the earlier ones are counted above.
    const room = Math.max(3, rows - 4 - 3);
    const hidden = Math.max(0, queue.length - room);
    return (
      <Box paddingX={2} flexDirection="column">
        {hidden > 0 ? <Text dimColor>↑ {hidden} more</Text> : null}
        {queue.slice(hidden).map(it => (
          <Text key={it.url} color={it.status === "ok" ? theme.success : it.status === "fail" ? theme.error : undefined} dimColor={it.status === "pending" || it.status === "skipped"}>
            {mark[it.status]} {it.status === "ok" ? it.note : it.status === "fail" ? it.note : it.url}{it.status === "skipped" && it.note ? `  ${it.note}` : ""}
          </Text>
        ))}
        {queueDone ? <Box marginTop={1}><Text dimColor>Done.</Text></Box> : null}
      </Box>
    );
  }

  // Select from discovered feeds
  if (mode === "selectFeed") {
    return (
      <Box flexDirection="column" paddingX={2}>
        <Text bold>Found {discoveredFeeds.length} feeds. Select one:</Text>
        <Box marginY={1} flexDirection="column">
          {discoveredFeeds.map((feed, i) => (
            <Text key={feed.url} inverse={i === selectedFeedIndex}>
              {i === selectedFeedIndex ? " > " : "   "}
              {feed.title || feed.url}
              <Text dimColor> ({feed.type})</Text>
            </Text>
          ))}
        </Box>
      </Box>
    );
  }

  // Edit mode
  if (mode === "edit" && selectedSub) {
    return (
      <Box flexDirection="column" paddingX={2}>
        <Box marginBottom={1} flexDirection="column">
          <Box>
            <Text bold={editField === "title"} color={editField === "title" ? theme.accent : undefined}>Title: </Text>
            {editField === "title" ? (
              <TextInput
                value={editTitle}
                onChange={setEditTitle}
                onSubmit={() => setEditField("category")}
              />
            ) : (
              <Text>{editTitle}</Text>
            )}
          </Box>
          <Box>
            <Text bold={editField === "category"} color={editField === "category" ? theme.accent : undefined}>Category: </Text>
            {editField === "category" ? (
              <TextInput
                value={editCategory}
                onChange={setEditCategory}
                onSubmit={() => setEditField("url")}
              />
            ) : (
              <Text>{editCategory}</Text>
            )}
          </Box>
          <Box>
            <Text bold={editField === "url"} color={editField === "url" ? theme.accent : undefined}>URL: </Text>
            {editField === "url" ? (
              <TextInput
                value={editUrl}
                onChange={setEditUrl}
                onSubmit={() => {
                  // Save all changes
                  if (editTitle !== selectedSub.title) {
                    q.updateFeedMeta(db, selectedSub.feedId, { title: editTitle });
                  }
                  if (editCategory !== selectedSub.category) {
                    q.updateSubscriptionCategory(db, userId, selectedSub.feedId, editCategory || "uncategorized");
                  }
                  if (editUrl !== selectedSub.url) {
                    q.updateFeedMeta(db, selectedSub.feedId, { url: editUrl });
                  }
                  setRefreshKey(k => k + 1);
                  setMode("browse");
                }}
              />
            ) : (
              <Text>{editUrl}</Text>
            )}
          </Box>
        </Box>
      </Box>
    );
  }

  // Confirm delete
  if (mode === "confirmDelete" && selectedSub) {
    return (
      <Box paddingX={2} paddingTop={1}>
      <Dialog
        title="Remove feed"
        message={`Remove "${selectedSub.title}"?`}
        onConfirm={() => {
          q.removeFeed(db, userId, selectedSub.url);
          setSelectedIndex(Math.max(0, selectedIndex - 1));
          setRefreshKey(k => k + 1);
          setMode("browse");
        }}
        onCancel={() => setMode("browse")}
      />
      </Box>
    );
  }

  // Browse mode: the list is windowed to the rows left under the status and
  // filter lines, with more-indicators like the post list.
  const headerLines = (statusMessage ? 1 : 0) + (filterEditing || filterQuery ? 1 : 0);
  const visibleCount = Math.max(1, rows - 4 - headerLines - 2 - (subs.length > rows - 4 - headerLines - 2 ? 2 : 0));   // -2: the hint line and its margin
  const offset = Math.max(0, Math.min(selectedIndex - visibleCount + 1, subs.length - visibleCount));
  const visible = subs.slice(offset, offset + visibleCount);
  const above = offset, below = Math.max(0, subs.length - offset - visibleCount);
  const titleW = Math.max(10, columns - 2 - 3 - 2 - 14 - 2 - 4 - 2 - 8);   // 8: room for the widest marker, "disabled"
  return (
    <Box flexDirection="column">
      {statusMessage && (
        <Box paddingX={2}>
          <Text color={statusMessage.startsWith("Error") ? theme.error : theme.success}>{statusMessage}</Text>
        </Box>
      )}
      {(filterEditing || filterQuery) && (
        <Box paddingX={1}>
          <Text>
            <Text color={theme.accent} bold>/ </Text>
            <LineText value={filterQuery} cursor={filterCursor ?? filterQuery.length} showCursor={filterEditing} ghost={filterEditing ? suggest(filterQuery, suggestCtx) : null} />
            {filterEditing && !filterQuery ? <Text dimColor> {FEEDS_REMINDER}</Text> : <Text dimColor> ({subs.length} of {allSubs.length})</Text>}
          </Text>
        </Box>
      )}
      {subs.length === 0 ? (
        <Box paddingX={2}>
          <Text dimColor>{filterQuery ? "No matches" : "No feeds. Press 'a' to add one."}</Text>
        </Box>
      ) : (
        <>
        {above > 0 ? <Box paddingX={1}><Text dimColor> ↑ {above} more</Text></Box> : null}
        {visible.map((sub, j) => { const i = offset + j; const unread = unreadByFeed.get(sub.feedId) ?? 0; return (
          <FeedRow key={sub.id} onClick={() => { if (i === selectedIndex) onViewFeed(sub.feedId); else setSelectedIndex(i); }}>
            <Text inverse={i === selectedIndex} dimColor={!!sub.lastError && i !== selectedIndex} wrap="truncate">
              {i === selectedIndex ? " > " : "   "}
              {padCut(sub.title || sub.url, titleW)}  <Text dimColor>{padCut(sub.category, 14)}</Text>  <Text color={theme.title}>{String(unread).padStart(4)}</Text>  {sub.fetchState !== "live" ? <Text color={theme.error} dimColor>{sub.fetchState}</Text> : sub.lastError ? <Text color={theme.error}>!</Text> : sub.paused ? <Text dimColor>paused</Text> : " "}
            </Text>
          </FeedRow>
        ); })}
        {below > 0 ? <Box paddingX={1}><Text dimColor> ↓ {below} more</Text></Box> : null}
        <Box marginTop={1} paddingX={2}>
          <Text dimColor>{healthLine(selectedSub)}</Text>
        </Box>
        </>
      )}
    </Box>
  );
}
