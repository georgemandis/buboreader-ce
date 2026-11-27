import { TEXT_WIDTHS, type TextWidth } from "./render/text-width";
import { Database } from "bun:sqlite";
import * as q from "./db/queries";
import type { LinkMode } from "./render/content";
import type { UntitledMode } from "./render/untitled";

export function readLinkMode(db: Database, userId: string): LinkMode {
  return q.getUserSetting(db, userId, "links") === "clickable" ? "clickable" : "urls";
}

// Clickable links make the most sense with the mouse on, so the first time a
// user enables the mouse (and has never chosen a link mode) links follow.
// An explicit choice, either way, is left alone.
export function resolveLinkModeOnMouseToggle(db: Database, userId: string, mouseOn: boolean): LinkMode {
  const explicit = q.getUserSetting(db, userId, "links");
  if (explicit === null && mouseOn) {
    q.setUserSetting(db, userId, "links", "clickable");
    return "clickable";
  }
  return readLinkMode(db, userId);
}

export type ReadingLayout = "panes" | "focus";
/** Two panes (list + article) or focus (one article at full width with a position strip). Default panes. */
export function readReadingLayout(db: Database, userId: string): ReadingLayout {
  return q.getUserSetting(db, userId, "reading_layout") === "focus" ? "focus" : "panes";
}
export function toggleReadingLayout(db: Database, userId: string): ReadingLayout {
  const next: ReadingLayout = readReadingLayout(db, userId) === "panes" ? "focus" : "panes";
  q.setUserSetting(db, userId, "reading_layout", next);
  return next;
}

/** Posts without a title: the "(untitled)" label (default) or the start of the post's text. */
export function readUntitledMode(db: Database, userId: string): UntitledMode {
  return q.getUserSetting(db, userId, "untitled") === "text" ? "text" : "label";
}
export function toggleUntitledMode(db: Database, userId: string): UntitledMode {
  const next: UntitledMode = readUntitledMode(db, userId) === "text" ? "label" : "text";
  q.setUserSetting(db, userId, "untitled", next);
  return next;
}

/** The cap on article text width in columns; 0 is full width (the default). */
export function readTextWidth(db: Database, userId: string): TextWidth {
  const n = Number(q.getUserSetting(db, userId, "text_width"));
  return (TEXT_WIDTHS as readonly number[]).includes(n) ? (n as TextWidth) : 0;
}
export function cycleTextWidth(db: Database, userId: string): TextWidth {
  const next = TEXT_WIDTHS[(TEXT_WIDTHS.indexOf(readTextWidth(db, userId)) + 1) % TEXT_WIDTHS.length]!;
  q.setUserSetting(db, userId, "text_width", String(next));
  return next;
}
