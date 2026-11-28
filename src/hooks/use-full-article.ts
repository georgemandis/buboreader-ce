import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Database } from "bun:sqlite";
import { fullArticleSwitch, storedFullArticle, fetchFullArticle, type FullArticle, type FullArticleOutcome, type FullArticleSwitch } from "../edition/articles";
import type { SessionContext } from "../edition/context";

// The state behind f and F in the post view. The feed's version is what a
// post opens on, always; the whole article (fetched from the post's site by
// the edition, when it offers that) shows only when the reader asks.

export interface FullArticleDeps {
  switchFor: (db: Database, userId: string, ctx: SessionContext) => FullArticleSwitch;
  stored: (db: Database, itemId: number) => FullArticle | null;
  fetch: (db: Database, userId: string, ctx: SessionContext, post: { id: number; link: string | null }, opts: { feedWords: number; force?: boolean }) => Promise<FullArticleOutcome>;
}
const EDITION: FullArticleDeps = { switchFor: fullArticleSwitch, stored: storedFullArticle, fetch: fetchFullArticle };

export const FETCHING = "Fetching the article…";
/** How long a failure stays on screen. */
const SAY_MS = 4000;

export interface FullArticleState {
  /** The reader has the feature on and this post has a web address to follow. */
  offered: boolean;
  /** An article is kept for this post: f shows it at once. */
  ready: boolean;
  /** The whole article is on screen (not the feed's version). */
  showing: boolean;
  /** What to draw instead of the feed's version, while showing. */
  full: { markdown: string; host: string } | null;
  /** "Fetching the article…", or why it could not be had. */
  status: string | null;
  /** f: fetch and show, show the kept one, or go back to the feed's version. */
  toggle(): void;
  /** F: fetch it again, replacing the kept one. Only while showing. */
  refetch(): void;
}

const hostOf = (link: string | null): string | null => {
  if (!link) return null;
  try { const u = new URL(link); return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.replace(/^www\./, "") : null; } catch { return null; }
};

/**
 * `who` is the reader (null where nothing may be fetched: a read-only
 * preview). `feedWords` is how long the feed's version is.
 */
export function useFullArticle(db: Database, who: { userId: string; ctx: SessionContext } | null, post: { id: number; link: string | null } | null, feedWords: number, deps: FullArticleDeps = EDITION): FullArticleState {
  const postId = post?.id ?? null;
  const host = hostOf(post?.link ?? null);
  const offered = useMemo(() => !!who && postId !== null && host !== null && deps.switchFor(db, who.userId, who.ctx) === "on", [db, who?.userId, who?.ctx, postId, host, deps]);

  const [article, setArticle] = useState<FullArticle | null>(null);
  const [showing, setShowing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const current = useRef<number | null>(postId);
  const fetching = useRef(false);
  const sayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; if (sayTimer.current) clearTimeout(sayTimer.current); }, []);

  // A new post: back to the feed's version, and whatever is kept for this one.
  useEffect(() => {
    current.current = postId;
    fetching.current = false;
    if (sayTimer.current) clearTimeout(sayTimer.current);
    setShowing(false);
    setStatus(null);
    setArticle(offered && postId !== null ? deps.stored(db, postId) : null);
  }, [db, postId, offered, deps]);

  const say = (text: string) => {
    if (sayTimer.current) clearTimeout(sayTimer.current);
    setStatus(text || null);
    if (text) sayTimer.current = setTimeout(() => { if (alive.current) setStatus(null); }, SAY_MS);
  };

  const run = (force: boolean) => {
    if (!who || !post || fetching.current) return;
    const id = post.id;
    fetching.current = true;
    if (sayTimer.current) clearTimeout(sayTimer.current);
    setStatus(FETCHING);
    deps.fetch(db, who.userId, who.ctx, post, { feedWords, force }).then(
      out => out,
      (): FullArticleOutcome => ({ ok: false, message: "Full articles are unavailable right now." }),
    ).then(out => {
      // The reader has moved on (or left): the article is kept for the post, and shown to nobody.
      if (!alive.current || current.current !== id) return;
      fetching.current = false;
      if (out.ok) { setArticle(out.article); setShowing(true); setStatus(null); }
      else say(out.message);
    });
  };

  const toggle = useCallback(() => {
    if (!offered) return;
    if (showing) { setShowing(false); return; }
    if (article) { setShowing(true); return; }
    run(false);
  }, [offered, showing, article, post?.id, feedWords]);

  const refetch = useCallback(() => {
    if (!offered || !showing) return;
    run(true);
  }, [offered, showing, post?.id, feedWords]);

  const full = useMemo(() => (showing && article && host ? { markdown: article.markdown, host } : null), [showing, article, host]);
  return { offered, ready: offered && article !== null, showing: full !== null, full, status, toggle, refetch };
}

/** How long a post's text is, for telling the fetcher what the feed already carried. */
export function wordCount(markdown: string): number {
  return markdown.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").split(/\s+/).filter(w => /[\p{L}\p{N}]/u.test(w)).length;
}

/** The footer's words for f and F. Nothing when the feature is not offered on this post. */
export function fullArticleHints(state: FullArticleState, refetch = true): { key: string; label: string; priority: number }[] {
  if (!state.offered) return [];
  if (!state.showing) return [{ key: "f", label: "full article", priority: 3 }];
  return [{ key: "f", label: "feed version", priority: 3 }, ...(refetch ? [{ key: "F", label: "fetch again", priority: 5 }] : [])];
}
