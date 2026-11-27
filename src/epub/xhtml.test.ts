import { describe, it, expect } from "bun:test";
import { prepareChapter, renderChapterXhtml, escapeXml } from "./xhtml";

const BASE = "https://example.com/posts/1";

describe("prepareChapter", () => {
  it("strips scripts, styles, and iframes", () => {
    const c = prepareChapter(`<p>keep</p><script>evil()</script><style>x{}</style><iframe src="a"></iframe>`, BASE);
    const out = renderChapterXhtml(c, "T", "", new Map());
    expect(out).toContain("keep");
    expect(out).not.toContain("script");
    expect(out).not.toContain("iframe");
  });

  it("resolves relative URLs against the post link", () => {
    const c = prepareChapter(`<a href="/other">link</a><img src="pic.png" alt="a pic"/>`, BASE);
    expect(c.imageUrls).toEqual(["https://example.com/posts/pic.png"]);
    const out = renderChapterXhtml(c, "T", "", new Map([["https://example.com/posts/pic.png", "images/img-1.png"]]));
    expect(out).toContain(`href="https://example.com/other"`);
    expect(out).toContain(`src="images/img-1.png"`);
  });

  it("replaces unmapped images with their alt text", () => {
    const c = prepareChapter(`<p>before <img src="https://x.com/gone.png" alt="a chart"/> after</p>`, BASE);
    const out = renderChapterXhtml(c, "T", "", new Map());
    expect(out).not.toContain("<img");
    expect(out).toContain("a chart");
  });

  it("emits XHTML: void elements self-close, doc has xml declaration and xhtml namespace", () => {
    const c = prepareChapter(`<p>line<br>more</p><img src="https://x.com/p.png" alt="">`, BASE);
    const out = renderChapterXhtml(c, "My <Title>", "Feed · 2026-07-03", new Map([["https://x.com/p.png", "images/img-1.png"]]));
    expect(out).toContain(`<?xml version="1.0" encoding="utf-8"?>`);
    expect(out).toContain(`xmlns="http://www.w3.org/1999/xhtml"`);
    expect(out).toContain("<br/>");
    expect(out).toContain('src="images/img-1.png"');
    expect(out).toMatch(/<img[^>]*\/>/);
    expect(out).toContain("My &lt;Title&gt;"); // title escaped in <h1> and <title>
    expect(out).toContain("Feed · 2026-07-03");
  });
});

describe("escapeXml", () => {
  it("escapes the five XML specials", () => {
    expect(escapeXml(`a & b < c > "d"`)).toBe("a &amp; b &lt; c &gt; &quot;d&quot;");
  });
});
