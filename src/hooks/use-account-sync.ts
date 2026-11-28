import { useCallback, useEffect, useRef, useState } from "react";
import { Database } from "bun:sqlite";
import { accountSync, answerMerge, ACCOUNT_SYNC_MS, type AccountNews, type MergeChoice } from "../edition/accounts";
import type { SessionContext } from "../edition/context";

// A session keeps itself current with the edition's accounts: once when it
// starts and then every so often, always in the background. The screen never
// waits for it, and a check that fails is simply silence.

export interface AccountSyncDeps {
  sync: (db: Database, userId: string, ctx: SessionContext) => Promise<AccountNews>;
  answer: (db: Database, userId: string, ctx: SessionContext, into: string, choice: MergeChoice) => { accountId: string };
  every: number;
}
const EDITION: AccountSyncDeps = { sync: accountSync, answer: answerMerge, every: ACCOUNT_SYNC_MS };

// A screen that has just changed something (a key connected in Settings) asks the session to look again now.
// Keyed by reader: a session host holds many readers, and only this one's session should stir.
const listeners = new Map<string, Set<() => void>>();
export function requestAccountSync(userId: string): void {
  for (const run of listeners.get(userId) ?? []) run();
}

/** What the reader is told once their two sets of feeds have become one. */
const DONE: Record<MergeChoice, string> = {
  merge: "Merged. Everything from both is here.",
  "keep-account": "This key now opens your account's feeds.",
  "keep-key": "Your account now has this key's feeds.",
};

export interface AccountSync {
  /** The reader must choose what to do with two accounts that are both theirs. */
  question: { into: string } | null;
  /** A line worth showing on Home. */
  notice: string | null;
  answer(choice: MergeChoice): void;
  /** Not now: nothing changes, and it is asked again next session. */
  later(): void;
}

/** `onMoved`: the session should carry on as another account, with a line saying why. */
export function useAccountSync(db: Database, userId: string, ctx: SessionContext, enabled: boolean, onMoved: (accountId: string, notice: string) => void, deps: AccountSyncDeps = EDITION): AccountSync {
  const [question, setQuestion] = useState<{ into: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const moved = useRef(onMoved);
  moved.current = onMoved;

  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const run = () => {
      deps.sync(db, userId, ctx).then(news => {
        if (!alive) return;
        if (news.kind === "moved") moved.current(news.accountId, news.notice);
        else if (news.kind === "choose") setQuestion({ into: news.into });
        else if (news.kind === "notice") setNotice(news.notice);
      }, () => { /* unreachable, or anything else: nothing to say */ });
    };
    run();
    const timer = setInterval(run, deps.every);
    const mine = listeners.get(userId) ?? new Set<() => void>();
    listeners.set(userId, mine); mine.add(run);
    return () => { alive = false; clearInterval(timer); mine.delete(run); if (mine.size === 0) listeners.delete(userId); };
  }, [db, userId, ctx, enabled, deps]);

  const answer = useCallback((choice: MergeChoice) => {
    if (!question) return;
    const into = question.into;
    setQuestion(null);
    try {
      const done = deps.answer(db, userId, ctx, into, choice);
      moved.current(done.accountId, DONE[choice]);
    } catch {
      setNotice("That could not be done just now. Nothing was changed.");
    }
  }, [question, db, userId, ctx, deps]);

  const later = useCallback(() => setQuestion(null), []);
  return { question, notice, answer, later };
}
