import { test, expect } from "bun:test";
import { relativeAge, humanDate, articleDate } from "./dates";

const now = new Date("2026-11-15T22:00:00Z");

test("relativeAge is compact: minutes, hours, days, months, years", () => {
  expect(relativeAge("2026-11-15T21:48:00Z", now)).toBe("12m");
  expect(relativeAge("2026-11-15T19:00:00Z", now)).toBe("3h");
  expect(relativeAge("2026-11-13T00:00:00Z", now)).toBe("2d");
  expect(relativeAge("2026-07-01T00:00:00Z", now)).toBe("4mo");
  expect(relativeAge("2024-01-01T00:00:00Z", now)).toBe("2y");
  expect(relativeAge("not a date", now)).toBe("");
});

test("humanDate and articleDate", () => {
  expect(humanDate("2026-11-13T21:48:40Z")).toBe("Nov 13, 2026");
  expect(articleDate("2026-11-13T21:48:40Z", now)).toBe("2d ago (Nov 13, 2026)");
  expect(articleDate("", now)).toBe("");
});

test("a zoneless SQLite timestamp is read as UTC whatever the process TZ", () => {
  const prev = process.env.TZ;
  process.env.TZ = "America/Los_Angeles";
  try {
    expect(relativeAge("2026-11-15 10:00:00", new Date("2026-11-15T12:00:00Z"))).toBe("2h");
    expect(humanDate("2026-11-15 23:30:00")).toBe("Nov 15, 2026");
  } finally { process.env.TZ = prev; }
});
