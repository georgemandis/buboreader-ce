import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Database } from "bun:sqlite";
import { fullArticleSwitch, storedFullArticle, fetchFullArticle, linkPostsMode, type FullArticle, type FullArticleOutcome, type FullArticleSwitch, type LinkPostsMode } from "../edition/articles";
import type { SessionContext } from "../edition/context";
import { postLinks, openingWords, type PostLink } from "../render/post-links";

// The state behind f and F in the post view. The feed's version is what a
// post opens on, always; the whole article (fetched from the post's site by
// the edition, when it offers that) shows only when the reader asks.
//
// A link post is the odd one: its own page has nothing more than the feed,
// and what the reader wants is the page it links to. Then, by the reader's
// setting, that page is fetched, or they are asked which link they mean, or
// the post is left as it is.

export interface FullArticleDeps {
  switchFor: (db: Database, userId: string, ctx: SessionContext) => FullArticleSwitch;
  stored: (db: Database, itemId: number) => FullArticle | null;
  fetch: (db: Database, userId: string, ctx: SessionContext, post: { id: number; link: string | null }, opts: { feedWords: number; feedStart?: string; force?: boolean; linkedUrl?: string }) => Promise<FullArticleOutcome>;
  linkMode: (db: Database, userId: string, ctx: SessionContext) => LinkPostsMode;
}
const EDITION: FullArticleDeps = { switchFor: fullArticleSwitch, stored: storedFullArticle, fetch: fetchFullArticle, linkMode: linkPostsMode };

export const FETCHING = "Fetching the article…";
/** Asked above the list of links, when a link post names more than one. */
export const LINK_QUESTION = "The feed already has the whole post. Fetch what it links to?";
/** Asked when a linked article is already showing and the reader wants a different one. */
export const LINK_QUESTION_AGAIN = "Fetch which link?";
/** How long a failure stays on screen. */
const SAY_MS = 4000;
/** How much of the feed's version is sent along, so a short extraction can be checked against it. */
const FEED_START_WORDS = 12;

export interface FullArticleState {
  /** The reader has the feature on and this post has a web address to follow. */
  offered: boolean;
  /** An article is kept for this post: f shows it at once. */
  ready: boolean;
  /** Which kind is kept: the post's own page, or a page it links to. Null when none is. */
  readyKind: "post" | "linked" | null;
  /** What is being asked, while `choices` is set. */
  question: string;
  /** The whole article is on screen (not the feed's version). */
  showing: boolean;
  /** What to draw instead of the feed's version, while showing: the post's own page, or the page it links to. */
  full: { markdown: string; host: string; kind: "post" | "linked" } | null;
  /** "Fetching the article…", or why it could not be had. */
  status: string | null;
  /** The links to choose among, while the reader is being asked which one. */
  choices: PostLink[] | null;
  /** f: fetch and show, show the kept one, or go back to the feed's version. */
  toggle(): void;
  /** F: fetch it again, replacing the kept one; on a linked article whose post has several links, ask which. Only while showing. */
  refetch(): void;
  /** A number key while being asked: fetch that link (1 is the first). */
  choose(n: number): void;
  /** Esc while being asked: never mind. */
  dismiss(): void;
}

const hostOf = (link: string | null): string | null => {
  if (!link) return null;
  try { const u = new URL(link); return u.protocol === "http:" || u.protocol === "https:" ? u.hostname.replace(/^www\./, "") : null; } catch { return null; }
};

// The platform's own word segmenter (Unicode's rules), as the fetcher uses: Chinese, Japanese and Thai
// are written without spaces, and splitting on spaces would count a whole article as a few words.
const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });

/** How long a post's text is, for telling the fetcher what the feed already carried. */
export function wordCount(markdown: string): number {
  let n = 0;
  for (const s of segmenter.segment(markdown.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1"))) if (s.isWordLike) n++;
  return n;
}

/**
 * `who` is the reader (null where nothing may be fetched: a read-only
 * preview). `feedMarkdown` is the feed's version of the post: its length and
 * opening words go to the fetcher, and its links are what a link post offers.
 */
export function useFullArticle(db: Database, who: { userId: string; ctx: SessionContext } | null, post: { id: number; link: string | null } | null, feedMarkdown: string, deps: FullArticleDeps = EDITION): FullArticleState {
  const postId = post?.id ?? null;
  const host = hostOf(post?.link ?? null);
  const offered = useMemo(() => !!who && postId !== null && host !== null && deps.switchFor(db, who.userId, who.ctx) === "on", [db, who?.userId, who?.ctx, postId, host, deps]);

  const [article, setArticle] = useState<FullArticle | null>(null);
  const [showing, setShowing] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [choices, setChoices] = useState<PostLink[] | null>(null);
  const [question, setQuestion] = useState(LINK_QUESTION);
  const current = useRef<number | null>(postId);
  const fetching = useRef(false);
  const sayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; if (sayTimer.current) clearTimeout(sayTimer.current); }, []);

  // A new post: back to the feed's version, no question pending, and whatever is kept for this one.
  useEffect(() => {
    current.current = postId;
    fetching.current = false;
    if (sayTimer.current) clearTimeout(sayTimer.current);
    setShowing(false);
    setStatus(null);
    setChoices(null);
    setArticle(offered && postId !== null ? deps.stored(db, postId) : null);
  }, [db, postId, offered, deps]);

  const say = (text: string) => {
    if (sayTimer.current) clearTimeout(sayTimer.current);
    setStatus(text || null);
    if (text) sayTimer.current = setTimeout(() => { if (alive.current) setStatus(null); }, SAY_MS);
  };

  const run = (how: { force?: boolean; linkedUrl?: string }) => {
    if (!who || !post || fetching.current) return;
    const id = post.id;
    fetching.current = true;
    if (sayTimer.current) clearTimeout(sayTimer.current);
    setChoices(null);
    setStatus(FETCHING);
    deps.fetch(db, who.userId, who.ctx, post, { feedWords: wordCount(feedMarkdown), feedStart: openingWords(feedMarkdown, FEED_START_WORDS), ...how }).then(
      out => out,
      (): FullArticleOutcome => ({ ok: false, message: "Full articles are unavailable right now." }),
    ).then(out => {
      // The reader has moved on (or left): the article is kept for the post, and shown to nobody.
      if (!alive.current || current.current !== id) return;
      fetching.current = false;
      if (out.ok) { setArticle(out.article); setShowing(true); setStatus(null); return; }
      // The post's own page has nothing more: a link post. What it links to, by the reader's setting.
      if (out.nothingMore && !how.linkedUrl && !how.force) {
        const mode = deps.linkMode(db, who.userId, who.ctx);
        // The post's links are read only when they will be used.
        const found = mode === "leave" ? { links: [], skipped: null } : postLinks(feedMarkdown, post.link);
        if (found.links.length === 0 && found.skipped) { say(`It links to a ${found.skipped}, not an article.`); return; }
        // Asked even when there is one link: nothing a post links to is fetched until the reader names it.
        if (found.links.length > 0) {
          setStatus(null);
          setQuestion(LINK_QUESTION);
          setChoices(found.links);
          return;
        }
      }
      say(out.message);
    });
  };

  const toggle = useCallback(() => {
    if (!offered) return;
    if (choices) { setChoices(null); return; }
    if (showing) { setShowing(false); return; }
    if (article) { setShowing(true); return; }
    run({});
  }, [offered, showing, article, choices, post?.id, feedMarkdown]);

  const refetch = useCallback(() => {
    if (!offered || !showing || !who || !post) return;
    // A linked article, and the post links to more than one page: which one is the reader's to say.
    if (article?.kind === "linked" && deps.linkMode(db, who.userId, who.ctx) !== "leave") {
      const found = postLinks(feedMarkdown, post.link);
      if (found.links.length > 1) { setQuestion(LINK_QUESTION_AGAIN); setChoices(found.links); return; }
    }
    run({ force: true });
  }, [offered, showing, article, post?.id, feedMarkdown]);

  const choose = useCallback((n: number) => {
    const pick = choices?.[n - 1];
    if (pick) run({ linkedUrl: pick.url });
  }, [choices, post?.id, feedMarkdown]);

  const dismiss = useCallback(() => setChoices(null), []);

  const full = useMemo(() => {
    if (!showing || !article) return null;
    // A linked article is from the site it was fetched from, not the post's.
    const from = (article.kind === "linked" ? hostOf(article.url) : null) ?? host;
    return from ? { markdown: article.markdown, host: from, kind: article.kind } : null;
  }, [showing, article, host]);
  const ready = offered && article !== null;
  return { offered, ready, readyKind: ready ? article!.kind : null, question, showing: full !== null, full, status, choices: offered ? choices : null, toggle, refetch, choose, dismiss };
}

/** The footer's words for f and F. Nothing when the feature is not offered on this post. */
export function fullArticleHints(state: FullArticleState, refetch = true): { key: string; label: string; priority: number }[] {
  if (!state.offered) return [];
  if (state.choices) return [{ key: "1-9", label: "fetch that link", priority: 1 }, { key: "Esc", label: "never mind", priority: 1 }];
  if (!state.showing) return [{ key: "f", label: "full article", priority: 3 }];
  return [{ key: "f", label: "feed version", priority: 3 }, ...(refetch ? [{ key: "F", label: "fetch again", priority: 5 }] : [])];
}
