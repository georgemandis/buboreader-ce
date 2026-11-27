import { test, expect, mock } from "bun:test";
import React from "react";
import { Box, Text } from "ink";
import { Dialog } from "./dialog";
import { ThemeProvider } from "../theme/context";
import { mountScreen } from "../test/ink-harness";

const YELLOW = "\x1b[33m";
const colorCodes = /\x1b\[(3[0-7]|9[0-7]|38;)/;

test("Dialog is a compact box inside a row container, never stretched to the container height", async () => {
  const s = mountScreen(
    <Box flexDirection="row" height={20} width={60}><Dialog title="Remove feed" message={'Remove "A feed"?'} onConfirm={() => {}} onCancel={() => {}} /><Text>side</Text></Box>,
    { columns: 60, rows: 24 },
  );
  const f = s.lastFrame();
  expect(f).toContain('Remove "A feed"?');
  expect(f).not.toContain("[y] Yes");                       // the footer carries y/n
  expect(f.split("\n").filter(l => l.includes("│")).length).toBeLessThanOrEqual(5);
  await s.unmount();
});

test("the border and title use the theme's title color; Mono uses none", async () => {
  process.env.FORCE_COLOR = "1";
  const bubo = mountScreen(<ThemeProvider name="bubo"><Dialog title="Hi" message="m" onConfirm={() => {}} onCancel={() => {}} /></ThemeProvider>, { columns: 60, rows: 20 });
  expect(bubo.output()).toContain(YELLOW);
  await bubo.unmount();
  const mono = mountScreen(<ThemeProvider name="mono"><Dialog title="Hi" message="m" onConfirm={() => {}} onCancel={() => {}} /></ThemeProvider>, { columns: 60, rows: 20 });
  expect(mono.output()).not.toMatch(colorCodes);
  await mono.unmount();
});

test("y confirms, n and Esc cancel", async () => {
  const onConfirm = mock(() => {}), onCancel = mock(() => {});
  const s = mountScreen(<Dialog title="T" message="m" onConfirm={onConfirm} onCancel={onCancel} />);
  await s.type("y"); expect(onConfirm).toHaveBeenCalledTimes(1);
  await s.type("n"); expect(onCancel).toHaveBeenCalledTimes(1);
  await s.type("\x1b"); expect(onCancel).toHaveBeenCalledTimes(2);
  await s.unmount();
});
