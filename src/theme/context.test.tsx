import { test, expect } from "bun:test";
import React from "react";
import { Header } from "../components/header";
import { ThemeProvider } from "./context";
import { mountScreen } from "../test/ink-harness";

test("Header colors follow the theme: Bubo paints the title yellow, Mono paints nothing", async () => {
  const bubo = mountScreen(<ThemeProvider name="bubo"><Header breadcrumbs={["Posts"]} dividerAt={30} activePane="left" /></ThemeProvider>);
  expect(bubo.output()).toContain("\x1b[33m");        // yellow
  expect(bubo.output()).toContain("\x1b[36m");        // cyan active rule
  await bubo.unmount();
  const mono = mountScreen(<ThemeProvider name="mono"><Header breadcrumbs={["Posts"]} dividerAt={30} activePane="left" /></ThemeProvider>);
  expect(mono.output()).not.toMatch(/\x1b\[3[1-6]m/);
  expect(mono.lastFrame()).toContain("Bubo Reader / Posts");
  await mono.unmount();
});
