import { createContext, useContext } from "react";

// Text width: on a very wide terminal, article text that runs to the edge is
// hard to read. A reader can cap the width of article text (Settings →
// Text width). 0 means full width, which is the default and what Bubo always
// did; the caps are column counts. 66 is the classic measure for prose.
// Lists, headers and footers are never capped: only what you read.

export const TEXT_WIDTHS = [0, 100, 80, 66] as const;
export type TextWidth = (typeof TEXT_WIDTHS)[number];

export const TextWidthContext = createContext<number>(0);
export const useTextWidth = () => useContext(TextWidthContext);

/** The width to draw article text at: the space available, or the reader's cap when that is narrower. */
export const capWidth = (available: number, cap: number): number => (cap > 0 ? Math.min(available, cap) : available);

export const textWidthLabel = (w: number): string => (w > 0 ? `${w} columns` : "full");

/** Left padding that puts a capped column in the middle of the space available (the full-screen reader). */
export const centerPad = (available: number, cap: number): number => Math.max(0, Math.floor((available - capWidth(available, cap)) / 2));
