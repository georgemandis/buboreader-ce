import { test, expect, describe } from "bun:test";
import { headerLines, eraseRectSequence } from "./image-viewer";

describe("eraseRectSequence", () => {
  test("overwrites the image rectangle with spaces, restoring the cursor", () => {
    const seq = eraseRectSequence(5, 10, 2, 4);
    expect(seq).toBe("\x1b7\x1b[0m\x1b[6;11H    \x1b[7;11H    \x1b8");
  });
});

describe("headerLines", () => {
  test("a caption follows the alt text on its own line, quoted; the same text is not shown twice", () => {
    const lines = headerLines(0, 2, "Strata", 60, "Figure 2: the layers");
    expect(lines).toEqual(["image 1 of 2: Strata", "“Figure 2: the layers”"]);
    expect(headerLines(0, 2, "Same", 60, "Same")).toEqual(["image 1 of 2: Same"]);
  });
  test("wraps long alt text over up to three lines and keeps the count line", () => {
    const alt = "A cross-section of geological strata. On the surface a person sits on the grass with a laptop, next to a cat, under a hovering UFO. Each layer below holds an older era of computing.";
    const lines = headerLines(0, 1, alt, 60);
    expect(lines[0]).toBe("image 1 of 1:");
    expect(lines.length).toBeLessThanOrEqual(4);
    expect(lines.join(" ")).toContain("hovering UFO");
    for (const l of lines) expect(l.length).toBeLessThanOrEqual(60);
  });
  test("truncates with an ellipsis when the alt is longer than three lines", () => {
    const lines = headerLines(1, 2, "word ".repeat(200), 20);
    expect(lines.length).toBe(4);
    expect(lines[3].endsWith("…")).toBe(true);
  });
  test("short alt stays on the count line", () => {
    expect(headerLines(0, 2, "Cat", 60)).toEqual(["image 1 of 2: Cat"]);
    expect(headerLines(0, 2, "", 60)).toEqual(["image 1 of 2"]);
  });
});
