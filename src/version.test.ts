import { test, expect } from "bun:test";

test("version is 0.29.1 in both places", async () => {
  const { VERSION } = await import("./version");
  const pkg = await Bun.file(new URL("./package.json", import.meta.url)).json();
  expect(VERSION).toBe("0.29.1");
  expect(pkg.version).toBe("0.29.1");
});
