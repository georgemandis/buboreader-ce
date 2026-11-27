import { test, expect, beforeEach, afterEach, describe } from "bun:test";
import { Database } from "bun:sqlite";
import { openDatabase, closeDatabase } from "./db/database";
import * as q from "./db/queries";
import { resolveLinkModeOnMouseToggle } from "./app-settings";

let db: Database;
beforeEach(() => { db = openDatabase(":memory:"); q.ensureUser(db, "u"); });
afterEach(() => closeDatabase(db));

describe("link mode follows the first mouse enable", () => {
  test("turning the mouse on with no explicit link setting switches links to clickable and persists it", () => {
    expect(resolveLinkModeOnMouseToggle(db, "u", true)).toBe("clickable");
    expect(q.getUserSetting(db, "u", "links")).toBe("clickable");
  });
  test("an explicit link setting is respected when the mouse is toggled", () => {
    q.setUserSetting(db, "u", "links", "urls");
    expect(resolveLinkModeOnMouseToggle(db, "u", true)).toBe("urls");
  });
  test("turning the mouse off leaves links alone", () => {
    expect(resolveLinkModeOnMouseToggle(db, "u", false)).toBe("urls");
    expect(q.getUserSetting(db, "u", "links")).toBeNull();
  });
});
