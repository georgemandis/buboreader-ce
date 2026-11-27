import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import stringWidth from "string-width";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { ThemeProvider } from "../theme/context";
import { mountScreen } from "../test/ink-harness";
import { readOwl, saveOwl } from "./owl";
import { DEFAULT_DESIGN, EARS, EYES, PROPS, OWL_COLORS } from "./owl-design";
import { OwlDesigner } from "./owl-designer";

const UP = "\x1b[A", DOWN = "\x1b[B", RIGHT = "\x1b[C", LEFT = "\x1b[D", BACKSPACE = "\x7f";
let db: Database;
let backs = 0;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); backs = 0; });
afterEach(() => closeDatabase(db));
const mount = (size = { columns: 100, rows: 30 }, holidayToday = false) =>
  mountScreen(<ThemeProvider name="bubo"><OwlDesigner db={db} userId="u" onBack={() => { backs++; }} holidayToday={holidayToday} /></ThemeProvider>, size);

describe("OwlDesigner", () => {
  test("shows the saved owl and six rows", async () => {
    const s = mount();
    const f = s.lastFrame();
    for (const text of ["[O.O]", ",___,", "Ears", "Eyes", "Prop", "Owl colour", "Prop colour", "Quip", "hoot", "theme"]) expect(f).toContain(text);
    expect(f).toMatch(/> Ears\s+<\s+,___,\s+>/);          // the cursor starts on Ears
    await s.unmount();
  });

  test("l steps ears and the preview follows; h wraps back", async () => {
    const s = mount();
    await s.type("l"); expect(s.lastFrame()).toContain("  ^^^^^");
    await s.type("hh"); expect(s.lastFrame()).toContain('  .-"-.');   // wrapped to the last ears
    await s.type(RIGHT); expect(s.lastFrame()).toContain("  ,___,");  // arrows step too
    await s.type(LEFT); expect(s.lastFrame()).toContain('  .-"-.');
    await s.unmount();
  });

  test("Enter saves and goes back", async () => {
    const s = mount();
    await s.type("l\r");
    expect(readOwl(db, "u").ears).toBe("spikes"); expect(backs).toBe(1);
    await s.unmount();
  });

  test("u goes back without saving", async () => {
    const s = mount();
    await s.type("lu");
    expect(readOwl(db, "u")).toEqual(DEFAULT_DESIGN); expect(backs).toBe(1);
    await s.unmount();
  });

  test("j and k move between rows and stop at the ends", async () => {
    const s = mount();
    await s.type("kj"); expect(s.lastFrame()).toMatch(/> Eyes/);
    await s.type("l"); expect(s.lastFrame()).toContain("[0.0]");
    await s.type("j"); await s.type("l"); expect(s.lastFrame()).toMatch(/> Prop\s+<\s+none\s+>/);
    await s.unmount();
  });

  test("r rolls parts and colours but keeps the quip", async () => {
    saveOwl(db, "u", { ...DEFAULT_DESIGN, quip: "mine" });
    const s = mount();
    await s.type("rrr\r");
    const d = readOwl(db, "u");
    expect(d.quip).toBe("mine");
    expect(EARS.some(p => p.id === d.ears)).toBe(true); expect(EYES.some(p => p.id === d.eyes)).toBe(true);
    expect(PROPS.some(p => p.id === d.prop)).toBe(true); expect(OWL_COLORS).toContain(d.color);
    await s.unmount();
  });

  test("on the Quip row letters are text, including j r u", async () => {
    const s = mount();
    await s.type("jjjjj"); expect(s.lastFrame()).toMatch(/> Quip\s+hoot_/);
    await s.type(BACKSPACE.repeat(4)); await s.type("jru!");
    expect(s.lastFrame()).toContain("jru!_"); expect(backs).toBe(0);
    await s.type("\r");
    expect(readOwl(db, "u").quip).toBe("jru!"); expect(backs).toBe(1);
    await s.unmount();
  });

  test("a pasted chunk is appended up to 12 and non-ASCII is dropped", async () => {
    const s = mount();
    await s.type("jjjjj"); await s.raw("é🦉 is a very long quip"); await s.type("\r");
    expect(readOwl(db, "u").quip).toBe("hoot is a ve");
    await s.unmount();
  });

  test("Tab and control keys leave the quip alone", async () => {
    const s = mount();
    await s.type("jjjjj"); await s.type("\t"); await s.raw("\x01"); await s.type("\r");
    expect(readOwl(db, "u").quip).toBe("hoot");
    await s.unmount();
  });

  test("arrow up leaves the Quip row; Esc there goes back unsaved", async () => {
    const s = mount();
    await s.type("jjjjj"); await s.type(UP); await s.type("l");       // now steps Prop colour
    expect(s.lastFrame()).toMatch(/> Prop colour\s+<\s+red\s+>/);
    await s.type(DOWN); await s.type("\x1b");
    expect(backs).toBe(1); expect(readOwl(db, "u")).toEqual(DEFAULT_DESIGN);
    await s.unmount();
  });

  test("colour rows step through the eight colours and back to theme", async () => {
    const s = mount();
    await s.type("jjj"); await s.type("l"); expect(s.lastFrame()).toMatch(/> Owl colour\s+<\s+red\s+>/);
    await s.type("lllllll"); expect(s.lastFrame()).toMatch(/> Owl colour\s+<\s+theme\s+>/);
    await s.type("h\r"); expect(readOwl(db, "u").color).toBe("white");
    await s.unmount();
  });

  // The app gives a screen rows - 4 lines (header and footer take the rest).
  const fits = (f: string, columns: number, rows: number) => {
    for (const line of f.split("\n")) expect(stringWidth(line)).toBeLessThanOrEqual(columns);
    expect(f.split("\n").length).toBeLessThanOrEqual(rows - 4);
    for (const label of ["Ears", "Eyes", "Prop", "Owl colour", "Prop colour", "Quip"]) expect(f).toContain(label);
  };

  test("fits a 60x12 terminal beside the preview", async () => {
    const s = mount({ columns: 60, rows: 12 });
    fits(s.lastFrame(), 60, 12); expect(s.lastFrame()).toContain("[O.O]");
    await s.unmount();
  });

  test("46 to 49 columns with the longest quip: no row wraps", async () => {
    saveOwl(db, "u", { ...DEFAULT_DESIGN, quip: "abcdefghijkl" });
    for (const columns of [46, 47, 48, 49, 50]) {
      const s = mount({ columns, rows: 30 });
      await s.type("jjjjj");
      const f = s.lastFrame();
      fits(f, columns, 30);
      expect(f).toMatch(/> Quip\s+abcdefghijkl_/); expect(f).toContain("[O.O]");
      expect(f.split("\n").filter(l => l.trim()).length).toBeLessThanOrEqual(11);
      await s.unmount();
    }
  });

  test("narrow and short: the rows win and the preview steps aside", async () => {
    const short = mount({ columns: 40, rows: 12 });
    fits(short.lastFrame(), 40, 12); expect(short.lastFrame()).not.toContain("[O.O]");
    await short.unmount();
    const tall = mount({ columns: 40, rows: 30 });
    fits(tall.lastFrame(), 40, 30); expect(tall.lastFrame()).toContain("[O.O]");
    await tall.unmount();
  });

  test("the holiday note never costs a row the six rows need", async () => {
    const s = mount({ columns: 60, rows: 10 }, true);          // six lines of room, all taken by rows
    fits(s.lastFrame(), 60, 10); expect(s.lastFrame()).not.toContain("holiday");
    await s.unmount();
    const narrow = mount({ columns: 52, rows: 30 }, true);     // one line, cut rather than wrapped
    fits(narrow.lastFrame(), 52, 30); expect(narrow.lastFrame()).toContain("A holiday owl");
    expect(narrow.lastFrame().split("\n").filter(l => l.trim()).length).toBe(7);
    await narrow.unmount();
  });

  test("keys that arrive in one chunk act in order on what the screen shows", async () => {
    let s = mount();
    await s.raw("\x1b[C\r");                                  // Right, Enter
    expect(readOwl(db, "u").ears).toBe("spikes"); expect(backs).toBe(1);
    await s.unmount();
    s = mount();
    await s.type("jjjjj"); await s.raw("\x7f\r");              // Backspace, Enter on the Quip row
    expect(readOwl(db, "u").quip).toBe("hoo"); expect(backs).toBe(2);
    await s.unmount();
    s = mount();
    await s.type("jjjj"); await s.raw("\x1b[Bu");               // Down onto Quip, then u is text
    expect(backs).toBe(2); expect(s.lastFrame()).toContain("hoou_");
    await s.unmount();
  });

  test("holiday note shows only when holidayToday", async () => {
    const off = mount(); expect(off.lastFrame()).not.toContain("holiday"); await off.unmount();
    const on = mount(undefined, true); expect(on.lastFrame()).toContain("A holiday owl is visiting Settings today."); await on.unmount();
  });

  test("mouse reports are ignored", async () => {
    const s = mount();
    await s.raw("\x1b[<0;10;5M"); await s.type("jjjjj"); await s.raw("\x1b[<0;10;5M"); await s.type("\r");
    expect(readOwl(db, "u")).toEqual(DEFAULT_DESIGN); expect(backs).toBe(1);
    await s.unmount();
  });
});
