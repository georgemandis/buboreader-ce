import { test, expect } from "bun:test";
import React from "react";
import { Box, Text } from "ink";
import { fitHints, useChrome, ChromeProvider, useChromeState, type Hint } from "./chrome";
import { Header } from "./header";
import { Footer } from "./footer";
import { mountScreen } from "../test/ink-harness";

test("fitHints keeps Esc and drops the highest-priority-number hints first, never truncating", () => {
  const hints: Hint[] = [
    { key: "j/k", label: "move", priority: 1 },
    { key: "y", label: "copy link", priority: 4 },
    { key: "M", label: "mark all", priority: 6 },
    { key: "Esc", label: "back", priority: 0 },
  ];
  expect(fitHints(hints, 200).map(h => h.key)).toEqual(["j/k", "y", "M", "Esc"]);
  // " j/k move  y copy link  Esc back " is 33 columns with the padding
  expect(fitHints(hints, 34).map(h => h.key)).toEqual(["j/k", "y", "Esc"]);
  expect(fitHints(hints, 30).map(h => h.key)).toEqual(["j/k", "Esc"]);
  expect(fitHints(hints, 12).map(h => h.key)).toEqual(["Esc"]);
});

test("ties in priority drop from the end, and the default priority is 5", () => {
  const hints: Hint[] = [{ key: "a", label: "add" }, { key: "e", label: "edit" }, { key: "x", label: "remove" }, { key: "Esc", label: "back", priority: 0 }];
  // " a add  e edit  Esc back " = 25
  expect(fitHints(hints, 26).map(h => h.key)).toEqual(["a", "e", "Esc"]);
});

function Shell({ children }: { children: React.ReactNode }) {
  const { breadcrumbs, hints } = useChromeState();
  return (
    <Box flexDirection="column" width={80}>
      <Header breadcrumbs={breadcrumbs} />
      {children}
      <Footer hints={hints} />
    </Box>
  );
}
function Probe() {
  useChrome({ breadcrumbs: ["Probe", "Deep"], hints: [{ key: "x", label: "remove" }, { key: "Esc", label: "back", priority: 0 }] });
  return <Text>body</Text>;
}
function Overlay() {
  useChrome({ hints: [{ key: "y", label: "yes", priority: 0 }, { key: "n", label: "no", priority: 0 }] });
  return <Text>dialog</Text>;
}

test("a screen publishes hints and breadcrumbs through useChrome; App renders them in the header and footer", async () => {
  const s = mountScreen(<ChromeProvider><Shell><Probe /></Shell></ChromeProvider>, { columns: 80, rows: 20 });
  await new Promise(r => setTimeout(r, 60));   // the publish happens in an effect
  const f = s.lastFrame();
  expect(f).toContain("Bubo Reader / Probe / Deep");
  expect(f).toMatch(/x remove\s+Esc back/);
  await s.unmount();
});

test("an overlay that publishes only hints overrides the hints and keeps the breadcrumbs; unmounting it restores the screen's hints", async () => {
  function Scene({ overlay }: { overlay: boolean }) {
    return <ChromeProvider><Shell><Probe />{overlay ? <Overlay /> : null}</Shell></ChromeProvider>;
  }
  const s = mountScreen(<Scene overlay />, { columns: 80, rows: 20 });
  await new Promise(r => setTimeout(r, 60));
  let f = s.lastFrame();
  expect(f).toContain("Bubo Reader / Probe / Deep");
  expect(f).toMatch(/y yes\s+n no/);
  expect(f).not.toContain("x remove");
  s.app.rerender(<Scene overlay={false} />);
  await new Promise(r => setTimeout(r, 60));
  f = s.lastFrame();
  expect(f).toMatch(/x remove\s+Esc back/);
  expect(f).not.toContain("y yes");
  await s.unmount();
});
