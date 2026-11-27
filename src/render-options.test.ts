import { test, expect } from "bun:test";
import { renderOptions } from "./render-options";

// Both editions' entry points draw the reader with these options. A CI-style
// variable in the environment must not make Ink decide the terminal is not
// interactive (it then draws nothing until the reader quits).
test("a real terminal is interactive whatever the environment says", () => {
  expect(renderOptions({ isTTY: true })).toEqual({ alternateScreen: true, incrementalRendering: true, interactive: true });
});
test("output that is not a terminal is not", () => {
  expect(renderOptions({ isTTY: false }).interactive).toBe(false);
  expect(renderOptions({}).interactive).toBe(false);
});
