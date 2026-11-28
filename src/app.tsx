import type { DrainRequest } from "./drain";
import { ProtocolProvider, type ProtocolStore } from "./images/protocol-context";
import React, { useState, useCallback, useEffect, useRef } from "react";
import { Box, useApp, useStdout } from "ink";
import { MouseProvider } from "./input/mouse-context";
import { MOUSE_ON, MOUSE_OFF } from "./input/mouse";
import { ThemeProvider } from "./theme/context";
import { nextThemeName } from "./theme/themes";
import { useTerminalSize } from "./hooks/use-terminal-size";
import { Database } from "bun:sqlite";
import { Loading } from "./components/loading";
import { Header } from "./components/header";
import { Footer } from "./components/footer";
import { ChromeProvider, useChromeState } from "./components/chrome";
import { useAccountSync } from "./hooks/use-account-sync";
import { MergeQuestion } from "./components/merge-question";
import { HomeScreen } from "./screens/home";
import { HOME_START, type Screen, type HomeSelection } from "./screens/screen";
import { HelpScreen } from "./screens/help";
import { PostsScreen } from "./screens/posts";
import { LOCAL_CONTEXT, type SessionContext } from "./edition/context";
import { EntryGate, extraScreens, joinedContext, useSessionEffects } from "./edition/shell";
import { afterUpdate } from "./edition/commands";
import { LinkModeContext, type LinkMode } from "./render/content";
import { readLinkMode, resolveLinkModeOnMouseToggle, readReadingLayout, toggleReadingLayout, readUntitledMode, toggleUntitledMode, readTextWidth, cycleTextWidth, type ReadingLayout } from "./app-settings";
import { TextWidthContext } from "./render/text-width";
import { UntitledContext, type UntitledMode } from "./render/untitled";

const AUTO_READ_MS = 5000;
import { FeedsScreen } from "./screens/feeds";
import { SearchScreen } from "./screens/search";
import { SettingsScreen } from "./screens/settings";
import type { UpdateProgress, UpdateSummary } from "./screens/settings";
import * as q from "./db/queries";
import { useDrain } from "./hooks/use-drain";
import { dirname } from "path";
import type { EventEmitter } from "events";

interface AppProps {
  db: Database;
  userId: string;
  /** Where this session is running; handed to the edition, never read here. */
  ctx?: SessionContext;
  /** A newcomer the edition must let in first: show its entry screen before anything else. */
  needsEntry?: boolean;
  /** The entry screen's poll interval (tests shorten it). */
  entryPollMs?: number;
  /** One line for the Home screen this session (the new-key notice). */
  notice?: string;
  /** The previous TUI session's start (Home's "since last visit"). */
  lastTuiAt?: string | null;
  /** A drain (deploy) ended this session: tui.tsx prints the exit lines after the unmount. */
  onDrainExit?: (version: string) => void;
  /** Where SIGUSR1/SIGUSR2 arrive (tests pass an emitter; `process` otherwise). */
  drainSignals?: EventEmitter;
  /** The directory holding drain.json: the database's directory. */
  dataDir?: string;
  /** After a drained deploy: the post Home shows first, with the cursor on it. */
  resumePostId?: number | null;
  /** Session host: drains arrive on `drainSignals` as events and drain.json is never read; `initialDrain` is one already under way. */
  sessionHost?: boolean;
  initialDrain?: DrainRequest | null;
  /** The server asked this session to leave after sitting idle; the place has been saved. */
  onIdleExit?: () => void;
  /** Session host: this reader's own image-protocol store. Absent in the single-process TUI, which keeps one for the process. */
  protocolStore?: ProtocolStore;
}


export function App(props: AppProps) {
  const body = <AppRoot {...props} />;
  return props.protocolStore ? <ProtocolProvider store={props.protocolStore}>{body}</ProtocolProvider> : body;
}

function AppRoot(props: AppProps) {
  // A key that joins an existing account from the entry screen restarts the
  // body as that account: every
  // per-user setting (theme, mouse, links, layout, auto-read) is read again
  // for the account instead of staying as it was for the unknown key.
  const [joinedAccount, setJoinedAccount] = useState<{ id: string; lastTuiAt: string | null; notice?: string } | null>(null);
  const { db } = props;
  const onJoinedAccount = useCallback((id: string, notice?: string) => setJoinedAccount({ id, lastTuiAt: q.readAndStampTuiSession(db, id), notice }), [db]);
  if (joinedAccount) {
    const ctx = props.ctx ? joinedContext(props.ctx) : props.ctx;
    return <ChromeProvider><AppBody key={joinedAccount.id} {...props} userId={joinedAccount.id} ctx={ctx} needsEntry={false} notice={joinedAccount.notice} lastTuiAt={joinedAccount.lastTuiAt} resumePostId={null} onJoinedAccount={onJoinedAccount} /></ChromeProvider>;
  }
  return <ChromeProvider><AppBody {...props} onJoinedAccount={onJoinedAccount} /></ChromeProvider>;
}

function AppBody({ db, userId: initialUserId, ctx = LOCAL_CONTEXT, needsEntry = false, entryPollMs, notice, lastTuiAt = null, onDrainExit, onIdleExit, sessionHost = false, initialDrain = null, drainSignals, dataDir, resumePostId = null, onJoinedAccount }: AppProps & { onJoinedAccount?: (accountId: string, notice?: string) => void }) {
  const [loading, setLoading] = useState(true);
  const [joined, setJoined] = useState(false);
  // A key accepted into an existing account continues as that account.
  const [joinedAs, setJoinedAs] = useState<string | null>(null);
  const userId = joinedAs ?? initialUserId;
  const [screen, setScreen] = useState<Screen>("home");
  // Home's cursor, scroll and filter survive every trip to another screen.
  // After a drained deploy the resume post takes the cursor once; from then on the selection is the reader's.
  const [homeSelection, setHomeSelection] = useState<HomeSelection>(() => (resumePostId != null ? { ...HOME_START, postId: resumePostId } : HOME_START));
  const [viewFeedId, setViewFeedId] = useState<number | undefined>();
  // A saved search opened from Home or Settings: Posts starts with its query.
  const [savedFilterQuery, setSavedFilterQuery] = useState<{ id: number; query: string } | null>(null);
  const [activePane, setActivePane] = useState<"left" | "right">("left");
  const { exit } = useApp();
  const { rows, columns: cols } = useTerminalSize();
  const { stdout } = useStdout();
  const chrome = useChromeState();
  // Kept current with the edition's accounts, in the background, once the reader is in. Another account to carry on as restarts the body.
  const accounts = useAccountSync(db, userId, ctx, !needsEntry || joined, (accountId, why) => { if (accountId !== userId) onJoinedAccount?.(accountId, why); });
  // A drain (deploy): the header counts down; at the deadline the reader's
  // place is saved (the post under the cursor on a post list, nothing
  // elsewhere), and the app exits so tui.tsx can print the two lines.
  const currentPost = useRef<number | null>(null);
  // Leaving at the server's request (a drain's deadline, an idle close): the
  // post under the cursor is remembered so the next session can offer it.
  const savePlace = () => {
    const member = !needsEntry || joined;
    const onList = screen === "home" || screen === "posts" || screen === "starred";
    if (member) q.setResumePost(db, userId, onList ? currentPost.current : null);
  };
  const drainStatus = useDrain({
    dir: sessionHost ? null : dataDir ?? dirname(db.filename), signals: drainSignals, initial: initialDrain,
    onDeadline: version => { savePlace(); onDrainExit?.(version); exit(); },
    onIdle: () => { savePlace(); onIdleExit?.(); exit(); },
  });
  const noteCurrentPost = useCallback((id: number | null) => { currentPost.current = id; }, []);

  // Mouse support is a per-user setting; enabling it turns on terminal mouse
  // reporting for this session (and off again on exit — see tui.tsx too).
  const [mouseEnabled, setMouseEnabled] = useState(() => q.getUserSetting(db, userId, "mouse") === "on");
  const toggleMouse = useCallback(() => {
    setMouseEnabled(v => {
      const next = !v;
      q.setUserSetting(db, userId, "mouse", next ? "on" : "off");
      setLinkMode(resolveLinkModeOnMouseToggle(db, userId, next));
      return next;
    });
  }, [db, userId]);
  // Theme is a per-user setting too; cycling previews live.
  const [themeName, setThemeName] = useState(() => q.getUserSetting(db, userId, "theme") ?? "bubo");
  const [linkMode, setLinkMode] = useState<LinkMode>(() => readLinkMode(db, userId));
  const [readingLayout, setReadingLayout] = useState<ReadingLayout>(() => readReadingLayout(db, userId));
  const toggleLayout = useCallback(() => setReadingLayout(toggleReadingLayout(db, userId)), [db, userId]);
  // What a post with no title shows: the "(untitled)" label, or the start of its text.
  const [untitledMode, setUntitledMode] = useState<UntitledMode>(() => readUntitledMode(db, userId));
  const toggleUntitled = useCallback(() => setUntitledMode(toggleUntitledMode(db, userId)), [db, userId]);
  // How wide article text runs on a wide terminal (0: to the edge).
  const [textWidth, setTextWidth] = useState<number>(() => readTextWidth(db, userId));
  const cycleText = useCallback(() => setTextWidth(cycleTextWidth(db, userId)), [db, userId]);
  const toggleLinkMode = useCallback(() => {
    setLinkMode(m => { const next: LinkMode = m === "urls" ? "clickable" : "urls"; q.setUserSetting(db, userId, "links", next); return next; });
  }, [db, userId]);
  // Auto mark-read: after lingering on a post for AUTO_READ_MS it is marked read.
  const [autoRead, setAutoRead] = useState(() => q.getUserSetting(db, userId, "auto_read") === "on");
  const toggleAutoRead = useCallback(() => {
    setAutoRead(v => { const next = !v; q.setUserSetting(db, userId, "auto_read", next ? "on" : "off"); return next; });
  }, [db, userId]);
  const cycleTheme = useCallback(() => {
    setThemeName(t => { const next = nextThemeName(t); q.setUserSetting(db, userId, "theme", next); return next; });
  }, [db, userId]);
  useEffect(() => {
    if (!stdout?.isTTY) return;
    stdout.write(mouseEnabled ? MOUSE_ON : MOUSE_OFF);
    return () => { if (mouseEnabled) stdout.write(MOUSE_OFF); };
  }, [mouseEnabled, stdout]);
  useSessionEffects(db, userId, ctx);

  const handleLoadingDone = useCallback(() => setLoading(false), []);
  const handleBack = useCallback(() => { setScreen("home"); setActivePane("left"); setSavedFilterQuery(null); setSavedSearch(null); setSettingsView("menu"); }, []);
  // A saved search opens in Posts with the filter applied; a saved search opens Search on its results.
  const [savedSearch, setSavedSearch] = useState<{ id: number; query: string } | null>(null);
  const [settingsView, setSettingsView] = useState<"menu" | "saved">("menu");
  const openSavedFilter = useCallback((f: { id: number; query: string; kind?: "filter" | "search" }) => {
    if (f.kind !== "filter") { setSavedSearch({ id: f.id, query: f.query }); setScreen("search"); return; }   // every saved item is a search since 0.19.5
    setViewFeedId(undefined); setSavedFilterQuery(f); setScreen("posts");
  }, []);
  const handleActivePaneChange = useCallback((pane: "left" | "right") => setActivePane(pane), []);
  const handleUpdate = useCallback(async (onProgress?: (p: UpdateProgress) => void): Promise<UpdateSummary> => {
    // No clearPostCache() needed here: post content is immutable per id
    // (upsertFeedItems is INSERT OR IGNORE), so a manual feed update can
    // only add new rows/ids, never mutate content behind a cached id.
    const { updateUserFeeds } = await import("./feeds/update-user");
    const summary = await updateUserFeeds(db, userId, { onProgress });
    afterUpdate(db, userId, ctx);
    return summary;
  }, [db, userId, ctx]);

  // Posts breadcrumbs: dynamic when viewing a feed or a saved search.
  const breadcrumbs = (() => {
    const base = screen === "posts" ? ["Posts"] : [];
    if (screen === "posts" && savedFilterQuery) {
      const f = q.listSavedFilters(db, userId).find(x => x.id === savedFilterQuery.id);
      return ["Saved", f?.name ?? savedFilterQuery.query];
    }
    if (screen === "posts" && viewFeedId) {
      const subs = q.getUserSubscriptions(db, userId);
      const feed = subs.find(s => s.feedId === viewFeedId);
      if (feed) return ["Feeds", feed.title || feed.url];
    }
    return base;
  })();

  if (needsEntry && !joined) {
    return <ThemeProvider name={themeName}><EntryGate db={db} userId={userId} ctx={ctx} pollMs={entryPollMs} onJoined={accountId => { if (accountId && accountId !== userId && onJoinedAccount) { onJoinedAccount(accountId); return; } if (accountId) setJoinedAs(accountId); setJoined(true); }} onQuit={exit} /></ThemeProvider>;
  }
  if (loading) {
    return <ThemeProvider name={themeName}><Loading onDone={handleLoadingDone} /></ThemeProvider>;
  }
  // This key and the reader's account both have feeds: nothing else until they have said what to do (or "later").
  if (accounts.question) {
    return <ThemeProvider name={themeName}><MergeQuestion onAnswer={accounts.answer} onLater={accounts.later} /></ThemeProvider>;
  }



  // Divider position for split-pane screens
  const hasSplitPane = ["posts", "starred", "search"].includes(screen) && cols >= 80;
  const dividerAt = hasSplitPane ? Math.floor(cols * 0.35) : undefined;

  return (
    <ThemeProvider name={themeName}>
    <LinkModeContext.Provider value={linkMode}>
    <UntitledContext.Provider value={untitledMode}>
    <TextWidthContext.Provider value={textWidth}>
    <MouseProvider enabled={mouseEnabled}>
    <Box flexDirection="column" height={rows} width={cols}>
      <Header breadcrumbs={chrome.breadcrumbs} summary={chrome.summary} dividerAt={dividerAt} activePane={activePane} onTitleClick={handleBack} status={drainStatus ?? undefined} />

      {/* The body is clipped to the rows between header and footer: a tall
          screen must never scroll "Bubo Reader" off the top of the terminal.
          The inner box refuses to shrink (Ink gives Text flexShrink 1, which
          would collapse lines onto each other); the outer box clips it. */}
      <Box flexGrow={1} height={Math.max(1, rows - 4)} overflowY="hidden" flexDirection="column">
      <Box flexShrink={0} flexGrow={1}>
        {screen === "home" && (
          <HomeScreen db={db} userId={userId} ctx={ctx} lastTuiAt={lastTuiAt} notice={notice ?? accounts.notice ?? undefined} selection={homeSelection} onSelectionChange={setHomeSelection} onCurrentPost={noteCurrentPost} resumePostId={resumePostId} onNavigate={setScreen} onOpenSavedFilter={openSavedFilter} onOpenSavedList={() => { setSettingsView("saved"); setScreen("settings"); }} onQuit={exit} autoReadMs={autoRead ? AUTO_READ_MS : 0} />
        )}
        {screen === "posts" && (
          <PostsScreen key={savedFilterQuery?.id ?? "posts"} db={db} userId={userId} ctx={ctx} filter="unread" feedId={viewFeedId} autoReadMs={autoRead ? AUTO_READ_MS : 0} initialFilterQuery={savedFilterQuery?.query} layout={readingLayout} contextLabel={breadcrumbs[breadcrumbs.length - 1]} breadcrumbs={breadcrumbs}
            initialSelection={!viewFeedId && !savedFilterQuery ? homeSelection : undefined} onSelectionChange={!viewFeedId && !savedFilterQuery ? setHomeSelection : undefined} onCurrentPost={noteCurrentPost} onBack={() => {
            if (viewFeedId) {
              setViewFeedId(undefined);
              setScreen("feeds");
              setActivePane("left");
            } else {
              handleBack();
            }
          }} onActivePaneChange={handleActivePaneChange} />
        )}
        {screen === "starred" && (
          <PostsScreen db={db} userId={userId} ctx={ctx} filter="starred" autoReadMs={autoRead ? AUTO_READ_MS : 0} layout={readingLayout} contextLabel="Starred" breadcrumbs={["Starred"]} onCurrentPost={noteCurrentPost} onBack={handleBack} onActivePaneChange={handleActivePaneChange} />
        )}
        {screen === "feeds" && (
          <FeedsScreen
            db={db}
            userId={userId}
            ctx={ctx}
            onBack={handleBack}
            onViewFeed={(feedId) => { setViewFeedId(feedId); setScreen("posts"); }}
          />
        )}
        {screen === "search" && (
          <SearchScreen autoReadMs={autoRead ? AUTO_READ_MS : 0} key={savedSearch?.id ?? "search"} initialQuery={savedSearch?.query} savedName={savedSearch ? q.listSavedFilters(db, userId).find(x => x.id === savedSearch.id)?.name : undefined} db={db} userId={userId} ctx={ctx} layout={readingLayout} onBack={handleBack} onSelectPost={() => {}} onActivePaneChange={handleActivePaneChange} />
        )}
        {screen === "help" && (
          <HelpScreen ctx={ctx} onBack={handleBack} />
        )}
        {extraScreens[screen]?.({ db, userId, ctx, onBack: handleBack })}
        {screen === "settings" && (
          <SettingsScreen key={settingsView} initialView={settingsView} db={db} userId={userId} onBack={handleBack} onUpdate={handleUpdate} textWidth={textWidth} onCycleTextWidth={cycleText} mouseEnabled={mouseEnabled} onToggleMouse={toggleMouse} themeName={themeName} onCycleTheme={cycleTheme} autoRead={autoRead} onToggleAutoRead={toggleAutoRead} linkMode={linkMode} onToggleLinkMode={toggleLinkMode} untitledMode={untitledMode} onToggleUntitled={toggleUntitled} ctx={ctx} onHelp={() => setScreen("help")} readingLayout={readingLayout} onToggleReadingLayout={toggleLayout} onOpenSavedFilter={openSavedFilter} onOpenStarred={() => setScreen("starred")} />
        )}
      </Box>
      </Box>

      <Footer hints={chrome.hints} dividerAt={dividerAt} activePane={activePane} />
    </Box>
    </MouseProvider>
    </TextWidthContext.Provider>
    </UntitledContext.Provider>
    </LinkModeContext.Provider>
    </ThemeProvider>
  );
}
