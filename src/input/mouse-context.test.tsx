import { test, expect, describe } from "bun:test";
import React, { useRef } from "react";
import { Box, Text } from "ink";
import type { DOMElement } from "ink";
import { mountScreen } from "../test/ink-harness";
import { MouseProvider, useClickable } from "./mouse-context";

function Row({ label, log }: { label: string; log: string[] }) {
  const ref = useRef<DOMElement>(null);
  useClickable(ref, {
    onClick: (local) => log.push(`click ${label} @${local.x},${local.y}`),
    onWheel: (dir) => log.push(`wheel ${label} ${dir}`),
  });
  return <Box ref={ref} paddingX={1}><Text>{label}</Text></Box>;
}
function Screen({ log, enabled = true }: { log: string[]; enabled?: boolean }) {
  return (
    <MouseProvider enabled={enabled}>
      <Box flexDirection="column" marginTop={2} marginLeft={4}>
        <Row label="one" log={log} />
        <Row label="two" log={log} />
      </Box>
    </MouseProvider>
  );
}

describe("MouseProvider + useClickable", () => {
  test("dispatches a click to the region under the cell, with local coordinates", async () => {
    const log: string[] = [];
    const s = mountScreen(<Screen log={log} />);
    await s.raw("[<0;7;4M");   // col 7 (1-based) → x=6, row 4 → y=3: inside "two" (top=3, left=4, paddingX=1)
    await s.raw("[<0;7;4m");   // release: ignored
    await s.raw("[<0;6;3M");   // row 3 → "one"
    expect(log).toEqual(["click two @2,0", "click one @1,0"]);
    await s.unmount();
  });
  test("wheel goes to the region under the pointer; clicks outside any region do nothing", async () => {
    const log: string[] = [];
    const s = mountScreen(<Screen log={log} />);
    await s.raw("[<64;6;3M"); await s.raw("[<65;6;4M"); await s.raw("[<0;1;1M");
    expect(log).toEqual(["wheel one -1", "wheel two 1"]);
    await s.unmount();
  });
  test("does nothing when disabled", async () => {
    const log: string[] = [];
    const s = mountScreen(<Screen log={log} enabled={false} />);
    await s.raw("[<0;6;3M");
    expect(log).toEqual([]);
    await s.unmount();
  });
});
