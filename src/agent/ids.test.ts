// Post ids on the command line are not database row ids. Row ids are shared
// by every account, so printing them would say how many posts the instance
// holds and where yours sit among everyone's. What is printed instead is an
// opaque token: reversible by the server, different for each account.
import { test, expect } from "bun:test";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { encodePostId, decodePostId } from "./ids";

test("a token is eight lowercase characters, round-trips, and says nothing about the row id", () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  const seen = new Set<string>();
  for (const id of [1, 2, 3, 4, 59027, 59028, 1_000_000, 2 ** 31, 2 ** 39 + 12345]) {
    const t = encodePostId(db, "u", id);
    expect(t).toMatch(/^[a-z2-7]{8}$/);
    expect(decodePostId(db, "u", t)).toBe(id);
    seen.add(t);
  }
  expect(seen.size).toBe(9);
  // Neighbouring rows do not get neighbouring tokens.
  const a = encodePostId(db, "u", 59027), b = encodePostId(db, "u", 59028);
  expect([...a].filter((ch, i) => ch === b[i]).length).toBeLessThan(6);
  expect(encodePostId(db, "u", 59027)).toBe(a);        // stable: the same post keeps its token
  closeDatabase(db);
});

test("the same post has a different token for each account, and one account's token means nothing to another", () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "ann"); q.ensureUser(db, "ben");
  const forAnn = encodePostId(db, "ann", 59027), forBen = encodePostId(db, "ben", 59027);
  expect(forAnn).not.toBe(forBen);
  expect(decodePostId(db, "ben", forAnn)).not.toBe(59027);
  closeDatabase(db);
});

test("tokens survive a restart (the secret is kept in the database) and differ between instances", () => {
  const dir = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "ids-"));
  const path = require("path").join(dir, "a.db");
  let db = openDatabase(path); q.ensureUser(db, "u");
  const t = encodePostId(db, "u", 4812);
  closeDatabase(db);
  db = openDatabase(path);
  expect(encodePostId(db, "u", 4812)).toBe(t); expect(decodePostId(db, "u", t)).toBe(4812);
  closeDatabase(db);
  const other = openDatabase(require("path").join(dir, "b.db")); q.ensureUser(other, "u");
  expect(encodePostId(other, "u", 4812)).not.toBe(t);
  closeDatabase(other);
});

test("anything that is not a token decodes to nothing; a bare row number is not accepted", () => {
  const db = openDatabase(":memory:"); q.ensureUser(db, "u");
  for (const bad of ["", "59027", "4812", "abc", "ABCDEFGH", "abcdefg1", "abcdefghi", "abcd-efg", "../../etc"]) expect(decodePostId(db, "u", bad), bad).toBeNull();
  closeDatabase(db);
});
