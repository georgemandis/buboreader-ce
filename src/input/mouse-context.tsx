import React, { createContext, useContext, useEffect, useRef, type RefObject } from "react";
import { useInput, type DOMElement } from "ink";
import { parseMouseReports } from "./mouse";

export interface Rect { left: number; top: number; width: number; height: number; }
export interface ClickableHandlers {
  onClick?: (local: { x: number; y: number }, abs: { col: number; row: number }) => void;
  onWheel?: (dir: 1 | -1, local: { x: number; y: number }) => void;
}
interface Region { ref: RefObject<DOMElement | null>; handlers: ClickableHandlers; }

// Absolute cell rectangle of an Ink DOM element: yoga positions are relative
// to the parent, so sum them up the tree. Null until laid out.
export function absoluteRect(node: DOMElement | null | undefined): Rect | null {
  if (!node?.yogaNode) return null;
  let left = 0, top = 0;
  for (let n: DOMElement | undefined = node; n; n = n.parentNode) {
    if (!n.yogaNode) break;
    left += n.yogaNode.getComputedLeft();
    top += n.yogaNode.getComputedTop();
  }
  return { left, top, width: node.yogaNode.getComputedWidth(), height: node.yogaNode.getComputedHeight() };
}

const MouseContext = createContext<{ register: (r: Region) => () => void } | null>(null);

export function MouseProvider({ enabled, children }: { enabled: boolean; children: React.ReactNode }) {
  const regions = useRef(new Set<Region>());
  const api = useRef({ register: (r: Region) => { regions.current.add(r); return () => { regions.current.delete(r); }; } });

  useInput((input) => {
    if (!enabled) return;
    for (const ev of parseMouseReports(input)) {
      if (ev.kind === "release") continue;
      if (ev.kind === "press" && ev.button !== 0) continue;
      // Innermost (smallest) region containing the cell wins.
      let best: { region: Region; rect: Rect } | null = null;
      const wantsWheel = ev.kind !== "press";
      for (const region of regions.current) {
        if (wantsWheel ? !region.handlers.onWheel : !region.handlers.onClick) continue;
        const rect = absoluteRect(region.ref.current);
        if (!rect) continue;
        if (ev.col < rect.left || ev.col >= rect.left + rect.width || ev.row < rect.top || ev.row >= rect.top + rect.height) continue;
        if (!best || rect.width * rect.height < best.rect.width * best.rect.height) best = { region, rect };
      }
      if (!best) continue;
      const local = { x: ev.col - best.rect.left, y: ev.row - best.rect.top };
      if (ev.kind === "press") best.region.handlers.onClick?.(local, { col: ev.col, row: ev.row });
      else best.region.handlers.onWheel?.(ev.kind === "wheel-up" ? -1 : 1, local);
    }
  }, { isActive: enabled });

  return <MouseContext.Provider value={api.current}>{children}</MouseContext.Provider>;
}

// Register an Ink Box (via ref) as a click/wheel target. Handlers are read
// through a ref so re-renders don't churn the registry.
export function useClickable(ref: RefObject<DOMElement | null>, handlers: ClickableHandlers): void {
  const ctx = useContext(MouseContext);
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    if (!ctx) return;
    const h: ClickableHandlers = {};
    if (handlers.onClick) h.onClick = (l, a) => latest.current.onClick?.(l, a);
    if (handlers.onWheel) h.onWheel = (d, l) => latest.current.onWheel?.(d, l);
    return ctx.register({ ref, handlers: h });
  }, [ctx, ref, Boolean(handlers.onClick), Boolean(handlers.onWheel)]);
}
