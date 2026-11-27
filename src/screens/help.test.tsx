import { test, expect, mock } from "bun:test";
import React from "react";
import { HelpScreen, helpMarkdown } from "./help";
import { mountScreen } from "../test/ink-harness";
import { LOCAL_CONTEXT } from "../edition/context";
import { remoteCommand } from "../edition/identity";

const h2s = (md: string) => [...md.matchAll(/^## (.+)$/gm)].map(m => m[1]);

test("the shared help has Home, the keys and the terminal commands", () => {
  expect(h2s(helpMarkdown())).toEqual(["Home", "Keys", "Connecting from the terminal"]);
  expect(helpMarkdown()).toContain("bubo html --today");
});
test("renders and scrolls at 40x20; Esc goes back", async () => {
  const onBack = mock(() => {});
  const s = mountScreen(<HelpScreen ctx={LOCAL_CONTEXT} onBack={onBack} />, { columns: 40, rows: 20 });
  expect(s.lastFrame()).toContain("Home");
  const top = s.lastFrame();
  await s.type("G");
  expect(s.lastFrame()).not.toBe(top);
  await s.type("\x1b");
  expect(onBack).toHaveBeenCalled();
  await s.unmount();
});

test("help only documents keys that exist: no o-to-open, q quits from the main menu", () => {
  const md = helpMarkdown();
  expect(md).not.toMatch(/`o`: open the post/);
  expect(md).not.toMatch(/`q` quits, `\?`/);
  expect(md).toMatch(/`q` quits from Home/);
});

test("the shared help names no service and no publishing; an edition fills its slots", () => {
  const md = helpMarkdown();
  expect(md).not.toMatch(/publish|supporter|hosted instance|\{\{/);   // the service's name comes from remoteCommand(), checked below
  expect(md).not.toContain("`O` ");   // no strip entry for a screen this edition does not have
  expect(md).toContain(`${remoteCommand("list")}`);
  expect(md).toContain("`,` Settings, `?` Help");
  const more = helpMarkdown({ slots: { "after-settings": "`X` Extra, " }, sections: "## More\n\nMore words." });
  expect(more).toContain("`,` Settings, `X` Extra, `?` Help");
  expect(h2s(more)).toEqual(["Home", "Keys", "Connecting from the terminal", "More"]);
  expect(more.endsWith("More words.\n")).toBe(true);
});

test("half a page is Ctrl-d/Ctrl-u, never plain d/u, since u goes back", () => {
  const md = helpMarkdown();
  expect(md).not.toMatch(/`d`\/`u`/);
  expect(md).toMatch(/`Ctrl-d`\/`Ctrl-u`, `g`\/`G`: half page/);
});

test("help names the paging keys and every way round the image viewer", () => {
  const text = helpMarkdown();
  expect(text).toContain("`Space`/`b`, `PgDn`/`PgUp`: a page down or up");
  expect(text).toContain("`n`/`p` or the arrow keys cycle");
  expect(text).toContain("`Ctrl-d`/`Ctrl-u`, `g`/`G`: half page down or up, top or bottom, in every list and article");
});
