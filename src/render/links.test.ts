import { test, expect, describe } from "bun:test";
import { renderMarkdown } from "./content";

const md = `Para with [a link](https://a.example/x) here.

* [Star Wars](https://archive.org/details/08) (1981)
* plain item

1. Footnote text. [↩](#fnref:abc "return to article")
`;
const OSC8 = (href: string) => `\x1b]8;;${href}\x07`;
// Drop SGR color/bold codes but keep OSC 8 hyperlink escapes.
const plain = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, "");

describe("link rendering", () => {
  test("links inside tight list items are rendered, not left as raw markdown", () => {
    const out = plain(renderMarkdown(md, { links: "urls" }));
    expect(out).not.toContain("[Star Wars](");
    expect(out).not.toContain("[↩](");
    expect(out).toContain("Star Wars (https://archive.org/details/08)");
  });
  test("urls mode shows the text followed by the URL and no hyperlink escapes", () => {
    const out = plain(renderMarkdown(md, { links: "urls" }));
    expect(out).toContain("a link (https://a.example/x)");
    expect(out).not.toContain("\x1b]8;;");
  });
  test("clickable mode hides the URL and wraps the text in an OSC 8 hyperlink", () => {
    const out = plain(renderMarkdown(md, { links: "clickable" }));
    expect(out).toContain(OSC8("https://a.example/x"));
    expect(out).toContain(OSC8("https://archive.org/details/08"));
    expect(out).not.toContain("(https://a.example/x)");
    expect(out).toMatch(/a link/);
  });
  test("the two modes do not share cache entries", () => {
    const a = renderMarkdown("[t](https://t.example)", { links: "urls" });
    const b = renderMarkdown("[t](https://t.example)", { links: "clickable" });
    expect(a).not.toBe(b);
    expect(renderMarkdown("[t](https://t.example)", { links: "urls" })).toBe(a);
  });
  test("defaults to urls mode", () => {
    expect(plain(renderMarkdown("[t](https://t.example)"))).toContain("t (https://t.example)");
  });
});
