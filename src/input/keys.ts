// Shared key tests for the screens' useInput handlers.
import type { Key } from "ink";

/** Esc, or a plain `u` (Gmail/Google Reader muscle memory). Never true for Ctrl-u, which scrolls. */
export const isBack = (input: string, key: Key): boolean => key.escape || (input === "u" && !key.ctrl && !key.meta);
/** Ctrl-d: half a page down (vim). */
export const isHalfDown = (input: string, key: Key): boolean => input === "d" && key.ctrl;
/** Ctrl-u: half a page up (vim). */
export const isHalfUp = (input: string, key: Key): boolean => input === "u" && key.ctrl;
