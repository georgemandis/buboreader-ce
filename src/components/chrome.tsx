// Chrome: the header breadcrumbs and the footer key hints are published by
// the screen (or overlay) that is on, through this context, and rendered
// once by App. A dialog can publish hints alone: for each field the most
// recently mounted publisher that provides it wins, and unmounting restores
// whatever was underneath.
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import stringWidth from "string-width";

export interface Hint { key: string; label: string; priority?: number }
export interface Chrome { breadcrumbs?: string[]; hints?: Hint[]; summary?: string }

const DEFAULT_PRIORITY = 5;
const PAD = 2;      // one column each side
const GAP = 2;

const hintWidth = (h: Hint) => stringWidth(`${h.key} ${h.label}`);
const rowWidth = (hints: Hint[]) => hints.reduce((w, h, i) => w + hintWidth(h) + (i > 0 ? GAP : 0), 0) + PAD;

/** The hints that fit in `width` columns, in their original order: the
 *  highest priority number goes first (ties from the end), whole. */
export function fitHints(hints: Hint[], width: number): Hint[] {
  let kept = hints.map((h, i) => ({ h, i }));
  while (kept.length > 0 && rowWidth(kept.map(k => k.h)) > width) {
    let drop = -1, worst = -Infinity;
    for (let j = 0; j < kept.length; j++) {
      const p = kept[j].h.priority ?? DEFAULT_PRIORITY;
      if (p >= worst) { worst = p; drop = j; }
    }
    kept.splice(drop, 1);
  }
  return kept.map(k => k.h);
}

interface Entry { id: number; chrome: Chrome }
interface ChromeApi { publish: (id: number, chrome: Chrome) => void; remove: (id: number) => void }
const Api = createContext<ChromeApi | null>(null);
const State = createContext<{ breadcrumbs: string[]; hints: Hint[]; summary?: string }>({ breadcrumbs: [], hints: [] });

export function ChromeProvider({ children }: { children: React.ReactNode }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const api = useMemo<ChromeApi>(() => ({
    publish: (id, chrome) => setEntries(es => {
      const i = es.findIndex(e => e.id === id);
      if (i === -1) return [...es, { id, chrome }];
      const next = es.slice(); next[i] = { id, chrome }; return next;
    }),
    remove: id => setEntries(es => es.filter(e => e.id !== id)),
  }), []);
  const state = useMemo(() => {
    let breadcrumbs: string[] = [], hints: Hint[] = [], summary: string | undefined;
    for (const e of entries) {
      if (e.chrome.breadcrumbs !== undefined) { breadcrumbs = e.chrome.breadcrumbs; summary = e.chrome.summary; }
      if (e.chrome.hints !== undefined) hints = e.chrome.hints;
    }
    return { breadcrumbs, hints, summary };
  }, [entries]);
  return <Api.Provider value={api}><State.Provider value={state}>{children}</State.Provider></Api.Provider>;
}

let nextId = 1;

/** Publish this component's chrome while it is mounted. */
export function useChrome(chrome: Chrome): void {
  const api = useContext(Api);
  const id = useRef(0);
  if (id.current === 0) id.current = nextId++;
  const key = JSON.stringify(chrome);
  useEffect(() => { api?.publish(id.current, JSON.parse(key)); }, [api, key]);
  useEffect(() => () => { api?.remove(id.current); }, [api]);
}

export function useChromeState() { return useContext(State); }

/** Imperative publisher for App-level code that is not a screen. */
export function useChromePublisher() {
  const api = useContext(Api);
  return useCallback((id: number, chrome: Chrome | null) => { if (!api) return; if (chrome) api.publish(id, chrome); else api.remove(id); }, [api]);
}
