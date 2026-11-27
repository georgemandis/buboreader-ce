import { test, expect } from "bun:test";
import { plural } from "./plural";

test("plural counts with the right noun", () => {
  expect(plural(1, "line")).toBe("1 line");
  expect(plural(2, "post")).toBe("2 posts");
  expect(plural(0, "feed")).toBe("0 feeds");
  expect(plural(1, "entry", "entries")).toBe("1 entry");
  expect(plural(3, "entry", "entries")).toBe("3 entries");
});
