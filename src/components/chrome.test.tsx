import { VERSION } from "../version";
import { test, expect, describe } from "bun:test";
import React from "react";
import { Footer } from "./footer";
import { Header } from "./header";
import { mountScreen } from "../test/ink-harness";
import { MouseProvider } from "../input/mouse-context";

const postsKeys = [
  { key: "j/k", label: "move", priority: 1 }, { key: "/", label: "filter", priority: 3 }, { key: "d/u", label: "½ page", priority: 7 },
  { key: "g/G", label: "top/end", priority: 7 }, { key: "h/l", label: "panes", priority: 4 }, { key: "s", label: "star", priority: 2 },
  { key: "m", label: "read/unread", priority: 1 }, { key: "y", label: "copy link", priority: 2 }, { key: "M", label: "mark all", priority: 5 }, { key: "r", label: "show read", priority: 6 }, { key: "Esc", label: "back", priority: 0 },
];
const lines = (f: string) => f.replace(/\n$/, "").split("\n");

describe("Footer", () => {
  test("never grows past two rows, even when the hints do not fit the width", async () => {
    for (const columns of [60, 80, 120]) {
      const s = mountScreen(<Footer hints={postsKeys} dividerAt={Math.floor(columns * 0.35)} activePane="left" />, { columns, rows: 30 });
      expect(lines(s.lastFrame()).length).toBe(2);
      await s.unmount();
    }
  });
  test("shows the credit when there is room and drops it when there is not", async () => {
    const wide = mountScreen(<Footer hints={postsKeys} dividerAt={70} activePane="left" />, { columns: 200, rows: 30 });
    expect(wide.lastFrame()).toContain(`Bubo Reader v${VERSION} by Less Software`);
    await wide.unmount();
    const narrow = mountScreen(<Footer hints={postsKeys} dividerAt={28} activePane="left" />, { columns: 80, rows: 30 });
    expect(narrow.lastFrame()).not.toContain("Less Software");
    expect(narrow.lastFrame()).toContain("j/k");
    await narrow.unmount();
  });
  test("never truncates mid-hint: a dropped hint vanishes whole and Esc back stays", async () => {
    const s = mountScreen(<Footer hints={postsKeys} />, { columns: 60, rows: 30 });
    const f = s.lastFrame();
    expect(f).not.toContain("…");
    expect(f).toContain("Esc back");
    expect(f).toContain("j/k move");
    expect(f).not.toMatch(/d\/u ½ page/);        // low priority, dropped whole
    await s.unmount();
  });
});

describe("Header", () => {
  test("the status slot is right-aligned, never truncated, and the breadcrumb yields to it", async () => {
    const s = mountScreen(<Header breadcrumbs={["Posts", "A very long feed title that goes on and on and on"]} status="Updating to 0.17.0 in 0:42" />, { columns: 60, rows: 4 });
    const line = lines(s.lastFrame())[0];
    expect(line).toMatch(/Updating to 0\.17\.0 in 0:42 $/);
    expect(line).toContain("Bubo Reader");
    expect(line).toContain("…");
    expect(lines(s.lastFrame()).length).toBeLessThanOrEqual(2);
    await s.unmount();
  });
  test("never grows past two rows with a long breadcrumb", async () => {
    const s = mountScreen(<Header breadcrumbs={["Feeds", "A very long feed title that goes on and on and on and on and on"]} dividerAt={21} activePane="left" />, { columns: 60, rows: 30 });
    expect(lines(s.lastFrame()).length).toBe(2);
    await s.unmount();
  });
});

describe("Header mouse", () => {
  test("clicking the Bubo Reader title goes home; clicking the breadcrumbs does not", async () => {
    let clicks = 0;
    const s = mountScreen(
      <MouseProvider enabled><Header breadcrumbs={["Posts", "Some Feed"]} onTitleClick={() => { clicks++; }} /></MouseProvider>,
      { columns: 120, rows: 30 },
    );
    expect(s.lastFrame()).toContain("Bubo Reader / Posts / Some Feed");
    await s.raw("[<0;3;1M");   // on "Bubo Reader" (col 3, row 1)
    expect(clicks).toBe(1);
    await s.raw("[<0;20;1M");  // on the breadcrumbs
    expect(clicks).toBe(1);
    await s.unmount();
  });
});
