import { test, expect } from "bun:test";
import { count } from "./number";

test("count groups thousands with commas and leaves small numbers alone", () => {
  expect(count(0)).toBe("0");
  expect(count(999)).toBe("999");
  expect(count(1000)).toBe("1,000");
  expect(count(12345)).toBe("12,345");
  expect(count(1234567)).toBe("1,234,567");
});
