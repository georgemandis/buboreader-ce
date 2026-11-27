// The detected image protocol belongs to one terminal. In a session host,
// two readers in one process must each have their own.
import { test, expect } from "bun:test";
import React from "react";
import { Text, useInput } from "ink";
import { ProtocolProvider, useProtocolStore, createProtocolStore } from "./protocol-context";
import { getDetectedProtocol, setDetectedProtocol } from "./terminal-caps";
import { mountScreen } from "../test/ink-harness";

function Show() {
  const store = useProtocolStore();
  const [, bump] = React.useState(0);
  useInput(input => { if (input === "b") { store.set("halfblock"); bump(n => n + 1); } });
  return <Text>protocol:{store.get()}</Text>;
}

test("two sessions with different terminals keep different protocols; changing one leaves the other", async () => {
  const a = mountScreen(<ProtocolProvider store={createProtocolStore({ kitty: true })}><Show /></ProtocolProvider>);
  const b = mountScreen(<ProtocolProvider store={createProtocolStore({ termProgram: "iTerm.app" })}><Show /></ProtocolProvider>);
  expect(a.lastFrame()).toContain("protocol:kitty"); expect(b.lastFrame()).toContain("protocol:iterm2");
  await a.type("b");
  expect(a.lastFrame()).toContain("protocol:halfblock"); expect(b.lastFrame()).toContain("protocol:iterm2");
  await a.unmount(); await b.unmount();
});
test("a store with no hints is half-blocks until the probe says otherwise", () => {
  const s = createProtocolStore({});
  expect(s.get()).toBe("halfblock"); s.set("kitty"); expect(s.get()).toBe("kitty");
});
test("without a provider there is one process-wide store, as before (the single-process TUI and existing callers)", async () => {
  setDetectedProtocol("kitty");
  const s = mountScreen(<Show />);
  expect(s.lastFrame()).toContain("protocol:kitty");
  await s.type("b");
  expect(getDetectedProtocol()).toBe("halfblock");
  await s.unmount();
});
