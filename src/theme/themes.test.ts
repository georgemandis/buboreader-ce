import { test, expect, describe } from "bun:test";
import { THEMES, THEME_NAMES, BASE_THEMES, getTheme, nextThemeName } from "./themes";
import { EXTRA_THEMES } from "../edition/themes";

describe("themes", () => {
  test("the reader's own six, Bubo first, then whatever the edition adds", () => {
    expect(Object.keys(BASE_THEMES)).toEqual(["bubo", "mono", "amber", "ocean", "forest", "rose"]);
    expect(THEME_NAMES).toEqual([...Object.keys(BASE_THEMES), ...Object.keys(EXTRA_THEMES)]);
  });
  test("every theme defines every role; Mono uses no colors at all", () => {
    const roles = ["accent", "title", "rule", "success", "error", "cursor"] as const;
    for (const name of THEME_NAMES) for (const r of roles) expect(THEMES[name]).toHaveProperty(r);
    for (const r of roles) expect(BASE_THEMES.mono[r]).toBeUndefined();
    expect(BASE_THEMES.bubo.accent).toBe("cyan");
    expect(BASE_THEMES.bubo.title).toBe("yellow");
  });
  test("getTheme falls back to Bubo for unknown or missing names", () => {
    expect(getTheme("nope").label).toBe("Bubo");
    expect(getTheme(null).label).toBe("Bubo");
    expect(getTheme("ocean").label).toBe("Ocean");
  });
  test("nextThemeName walks every theme in order and wraps", () => {
    expect(nextThemeName("bubo")).toBe("mono");
    expect(nextThemeName("garbage")).toBe("mono");   // unknown is treated as Bubo
    let name = "bubo"; const seen: string[] = [];
    for (let i = 0; i < THEME_NAMES.length; i++) { seen.push(name); name = nextThemeName(name); }
    expect(seen).toEqual(THEME_NAMES);
    expect(name).toBe("bubo");
  });
});
