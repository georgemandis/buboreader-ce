// The cursor's cell in a text field is a whole character. Found by Bombadil
// (bombadil/README.md): with the cursor on a 🎑, the cell drew half of it and
// the terminal showed "��".
import { test, expect } from "bun:test";
import React from "react";
import { LineText } from "./line-input";
import { mountScreen } from "../test/ink-harness";

test("the cursor on an emoji, a flag, a joined family or an accented letter draws the whole character", async () => {
  for (const ch of ["🎑", "🇯🇵", "👨‍👩‍👧", "e\u0301", "漢"]) {
    const app = mountScreen(<LineText value={`a${ch}b`} cursor={1} />, { columns: 40, rows: 3 });
    const raw = app.lastFrameRaw();
    expect(raw).not.toContain("\uFFFD");
    expect(app.lastFrame()).toContain(`a${ch}b`);
    expect(raw).toMatch(new RegExp(`\\x1b\\[7m${ch.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
    await app.unmount();
  }
});
