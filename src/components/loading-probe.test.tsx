import { test, expect } from "bun:test";
import React from "react";
import { Loading } from "./loading";
import { mountScreen } from "../test/ink-harness";
import { PROBE_SEQUENCE, getDetectedProtocol, setDetectedProtocol } from "../images/terminal-caps";

test("Loading probes the terminal and records the detected image protocol", async () => {
  setDetectedProtocol("halfblock");
  const s = mountScreen(<Loading onDone={() => {}} />);
  expect(s.output()).toContain(PROBE_SEQUENCE);
  await s.raw("_Gi=31;OK\\"); await s.raw("[?62;22c");
  await new Promise(r => setTimeout(r, 50));
  expect(getDetectedProtocol()).toBe("kitty");
  setDetectedProtocol("halfblock");
  await s.unmount();
});
