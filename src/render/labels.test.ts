import { test, expect, describe } from "bun:test";
import { cleanDisplayName } from "./labels";

describe("cleanDisplayName", () => {
  test("trims, strips escapes and control chars, caps at 40", () => {
    expect(cleanDisplayName("  George \x1b[31mM\x1b[0m\n ")).toBe("George M");
    expect(cleanDisplayName("x".repeat(60)).length).toBe(40);
    expect(cleanDisplayName("   ")).toBe("");
    expect(cleanDisplayName("ab\u202Ecd\u200Bef")).toBe("abcdef");   // bidi override and zero-width stripped
    expect(cleanDisplayName("Renée 🦉")).toBe("Renée 🦉");
  });
});
