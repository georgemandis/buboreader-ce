import { test, expect, describe } from "bun:test";
import React from "react";
import { render } from "ink";
import { PassThrough, Writable } from "stream";
import { ContentRenderer } from "./content";
import { ArticleView } from "../components/article-view";
import type { PostWithState } from "../types";

// Minimal headless Ink harness: a non-TTY stdout/stdin so render() works in tests.
function mount(element: React.ReactElement) {
  const stdout = Object.assign(new Writable({ write: (_c, _e, cb) => cb() }), { columns: 80, rows: 24, isTTY: false });
  const stdin = Object.assign(new PassThrough(), { isTTY: false, setRawMode: () => {} });
  return render(element, { stdout: stdout as any, stdin: stdin as any, stderr: stdout as any, exitOnCtrlC: false, patchConsole: false });
}

// Regression: navigating from a post with content to one with empty content (and
// back) must not change the number of hooks ContentRenderer/ArticleView call.
// Before the fix this threw "Rendered fewer/more hooks than expected" and
// killed the SSH session when holding j across such a post.
test("ContentRenderer survives content → empty → content without hook-order errors", async () => {
  const app = mount(<ContentRenderer markdown="hello" height={10} />);
  app.rerender(<ContentRenderer markdown="" height={10} />);
  app.rerender(<ContentRenderer markdown="hello again" height={10} />);
  app.rerender(<ContentRenderer markdown="no height" />);
  app.rerender(<ContentRenderer markdown="back" height={10} />);
  app.unmount();
  await expect(app.waitUntilExit()).resolves.toBeUndefined();
});

const post = (id: number): PostWithState => ({
  id, feedId: 1, guid: String(id), title: `Post ${id}`, link: "https://example.com/" + id,
  content: "<p>body</p>", summary: "", pubDate: "2026-01-01", author: "", imageUrl: null,
  read: 0, starred: 0, feedTitle: "Feed", category: null,
} as unknown as PostWithState);

test("ArticleView survives post → null → post without hook-order errors", async () => {
  const app = mount(<ArticleView post={post(1)} width={60} height={10} />);
  app.rerender(<ArticleView post={null} width={60} height={10} />);
  app.rerender(<ArticleView post={post(2)} width={60} height={10} />);
  app.unmount();
  await expect(app.waitUntilExit()).resolves.toBeUndefined();
});

import { mountScreen } from "../test/ink-harness";

test("ArticleView shows a numbered placeholder with an absolute URL instead of raw image markdown", async () => {
  const p = post(7);
  (p as any).link = "https://george.mand.is/2026/10/post/";
  (p as any).content = '<p>Intro</p><img src="/media/strata.jpg" alt="A cross-section of strata"><p>After</p>';
  const s = mountScreen(<ArticleView post={p} width={100} height={20} />, { columns: 110, rows: 24 });
  const frame = s.lastFrame();
  expect(frame).not.toContain("![");
  expect(frame).toContain("[image 1: A cross-section of strata]");
  expect(frame).toContain("https://george.mand.is/media/strata.jpg");
  await s.unmount();
});

import { renderMarkdown } from "./content";
import { mountScreen } from "../test/ink-harness";
const strip = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

test("headings render without the # marks", () => {
  const out = strip(renderMarkdown("## A heading\n\nText.\n"));
  expect(out).not.toContain("#");
  expect(out).toContain("A heading");
});

test("a wrapped bullet keeps a hanging indent under its text", async () => {
  const md = "- a long bullet that goes on and on and on and on and on and on and on and on\n- short\n";
  const s = mountScreen(<ContentRenderer markdown={md} width={40} height={12} />, { columns: 40, rows: 14 });
  const lines = s.lastFrame().split("\n").filter(l => l.trim());
  const first = lines.findIndex(l => l.includes("a long bullet"));
  expect(first).toBeGreaterThan(-1);
  const next = lines.findIndex(l => /^\s*\* short/.test(l));
  expect(next).toBeGreaterThan(first + 1);
  for (const l of lines.slice(first + 1, next)) { expect(l).toMatch(/^\s{5,}\S/); expect(l).not.toMatch(/\s{2}\S.*\s{2}\S/); }   // indented under the text, no doubled spaces
  await s.unmount();
});

test("a long URL inside a bullet is never broken by an inserted space, and numbered items align", async () => {
  const url = "https://example.com/a/very/long/path/that/goes/on/forever/and/ever/more/stuff/here.html";
  const md = `- see ${url} for details and more words after it\n1. first numbered item that is long enough to wrap onto another line for sure\n2. second\n`;
  const s = mountScreen(<ContentRenderer markdown={md} width={40} height={20} />, { columns: 40, rows: 22 });
  const lines = s.lastFrame().split("\n");
  const joined = lines.map(l => l.trim()).join("");
  expect(joined).toContain(url);                       // continuation lines joined with nothing: no space was inserted into the URL
  const first = lines.findIndex(l => /1\.\s+first numbered/.test(l));
  const indent = lines[first].match(/^\s*1\.\s+/)![0].length;
  const cont = lines[first + 1];
  expect(cont.search(/\S/)).toBe(indent);
  await s.unmount();
});

// A line whose last word ends exactly at the edge: the space after it must not
// start the next line (it showed as prose indented by one letter).
describe("wrapLines: the space at a break belongs to neither line", () => {
  const { wrapLines } = require("./content") as typeof import("./content");
  const B = "\x1b[1m", b = "\x1b[22m";
  test("a word that ends at the edge leaves no space at the start of the next line", () => {
    expect(wrapLines("year, we pushed back to Friday, October 2. That was to give us all some room", 42))
      .toEqual(["year, we pushed back to Friday, October 2.", "That was to give us all some room"]);
    expect(wrapLines("abc def ghi jk", 3)).toEqual(["abc", "def", "ghi", "jk"]);
  });
  test("styled text too: the space can sit behind a colour code", () => {
    expect(wrapLines(`${B}bold words${b} and more`, 5).map(l => l.replace(/\x1b\[[0-9;]*m/g, ""))).toEqual(["bold", "words", "and", "more"]);
  });
  test("indentation the author wrote is kept: only the break's own space goes", () => {
    expect(wrapLines("    indented code line that is long enough to wrap around", 20)).toEqual(["    indented code", "line that is long", "enough to wrap", "around"]);
    expect(wrapLines("    four\n  two\n\nplain", 40)).toEqual(["    four", "  two", "", "plain"]);
  });
  test("a list item's continuation lines still hang under its text", () => {
    expect(wrapLines("• one two three four five six seven", 14)).toEqual(["• one two", "  three four", "  five six", "  seven"]);
  });
});
