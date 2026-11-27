// Color themes map a handful of UI roles onto the terminal's own ANSI colors,
// so every theme inherits the terminal's background and exact shades. An
// undefined role means "terminal default foreground".

import { EXTRA_THEMES } from "../edition/themes";

export type ThemeColor = string | undefined;
export interface Theme {
  label: string;
  accent: ThemeColor;   // active pane rules, key hints, filter prompt
  title: ThemeColor;    // "Bubo Reader", dates, dialog titles, starred
  rule: ThemeColor;     // inactive rules and dividers
  success: ThemeColor;  // notices
  error: ThemeColor;    // errors
  cursor: ThemeColor;   // splash cursor
}

/** The reader's own themes. An edition may add more after them (edition/themes.ts). */
export const BASE_THEMES = {
  bubo:   { label: "Bubo",   accent: "cyan",    title: "yellow",  rule: "gray", success: "green", error: "red", cursor: "magenta" },
  mono:   { label: "Mono",   accent: undefined, title: undefined, rule: undefined, success: undefined, error: undefined, cursor: undefined },
  amber:  { label: "Amber",  accent: "yellow",  title: "yellowBright", rule: "gray", success: "yellow", error: "red", cursor: "yellow" },
  ocean:  { label: "Ocean",  accent: "blue",    title: "cyan",    rule: "gray", success: "cyan",  error: "red", cursor: "blue" },
  forest: { label: "Forest", accent: "green",   title: "greenBright", rule: "gray", success: "green", error: "red", cursor: "green" },
  rose:   { label: "Rose",   accent: "magenta", title: "magentaBright", rule: "gray", success: "magenta", error: "red", cursor: "magenta" },
} as const satisfies Record<string, Theme>;

export const THEMES: Record<string, Theme> = { ...BASE_THEMES, ...EXTRA_THEMES };

/** A theme's key: one of BASE_THEMES or of the edition's. */
export type ThemeName = string;
export const THEME_NAMES = Object.keys(THEMES) as ThemeName[];

export function isThemeName(name: unknown): name is ThemeName {
  return typeof name === "string" && name in THEMES;
}

export function getTheme(name: string | null | undefined): Theme {
  return isThemeName(name) ? THEMES[name]! : BASE_THEMES.bubo;
}

export function nextThemeName(name: string): ThemeName {
  const i = isThemeName(name) ? THEME_NAMES.indexOf(name) : 0; // unknown → treated as Bubo
  return THEME_NAMES[(i + 1) % THEME_NAMES.length]!;
}
