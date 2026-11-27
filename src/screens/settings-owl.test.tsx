import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { owlLines, readOwl } from "../components/owl";
import { DEFAULT_DESIGN, serializeDesign } from "../components/owl-design";
import { SettingsScreen } from "./settings";
import { mountScreen } from "../test/ink-harness";
import { LOCAL_CONTEXT } from "../edition/context";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));
const mount = (columns = 120) => mountScreen(<SettingsScreen db={db} userId="u" onBack={() => {}} onUpdate={async () => {}} ctx={LOCAL_CONTEXT} />, { columns, rows: 40 });

describe("Settings owl", () => {
  test("no owl under 70 columns", async () => {
    const s = mount(60);
    expect(s.lastFrame()).not.toContain(owlLines("plain")[1]);
    expect(s.lastFrame()).toContain("Stats");
    await s.unmount();
  });
  test("with nothing saved the owl is the classic one", async () => {
    const s = mount();
    expect(s.lastFrame()).toContain(owlLines("classic")[1]);
    await s.unmount();
  });
  test("the saved design shows, and the Owl row is there", async () => {
    q.setUserSetting(db, "u", "owl", "snowy");
    const s = mount();
    expect(s.lastFrame()).toContain("[o.o]"); expect(s.lastFrame()).toContain("Owl: design your own");
    await s.unmount();
  });
  test("the Owl row opens the designer, and a saved change shows in Settings", async () => {
    const s = mount();
    await s.type("jjjjjj");                                  // layout → autoread, links, mouse, saved, theme, owl
    expect(s.lastFrame()).toContain("> Owl: design your own");
    await s.type("\r"); expect(s.lastFrame()).toContain("Prop colour"); expect(s.lastFrame()).not.toContain("Stats");
    await s.type("l\r");
    expect(s.lastFrame()).toContain("  ^^^^^"); expect(s.lastFrame()).toContain("Stats");
    expect(readOwl(db, "u").ears).toBe("spikes");
    await s.unmount();
  });
  test("u typed into the quip stays in the designer; u on a list row returns to Settings", async () => {
    const s = mount();
    await s.type("jjjjjj\r"); await s.type("jjjjj"); await s.type("u");
    expect(s.lastFrame()).toContain("Prop colour"); expect(s.lastFrame()).toContain("hootu_");
    await s.type("\x1b[A"); await s.type("u");
    expect(s.lastFrame()).toContain("Stats"); expect(s.lastFrame()).not.toContain("Prop colour");
    expect(readOwl(db, "u")).toEqual(DEFAULT_DESIGN);       // back does not save
    await s.unmount();
  });
});

