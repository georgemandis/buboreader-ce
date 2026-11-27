import { describe, it, expect } from "bun:test";
import { htmlToMarkdown } from "./html-to-md";

describe("htmlToMarkdown", () => {
  it("converts paragraphs", () => {
    expect(htmlToMarkdown("<p>Hello world</p>")).toContain("Hello world");
  });

  it("converts headings", () => {
    expect(htmlToMarkdown("<h2>Title</h2>")).toContain("## Title");
  });

  it("converts links", () => {
    const result = htmlToMarkdown('<a href="https://example.com">click</a>');
    expect(result).toContain("[click](https://example.com)");
  });

  it("converts images to markdown", () => {
    const result = htmlToMarkdown('<img src="https://example.com/img.png" alt="photo" />');
    expect(result).toContain("![photo](https://example.com/img.png)");
  });

  it("handles empty/null content", () => {
    expect(htmlToMarkdown("")).toBe("");
    expect(htmlToMarkdown(null as any)).toBe("");
  });

  it("strips script and style tags", () => {
    const result = htmlToMarkdown("<p>text</p><script>alert(1)</script><style>.x{}</style>");
    expect(result).not.toContain("alert");
    expect(result).not.toContain(".x");
  });
});

it("a figure's figcaption travels with its image as the markdown title", () => {
  const md = htmlToMarkdown('<figure><img src="https://x.example/s.jpg" alt="Strata"><figcaption>Figure 2: the <em>layers</em></figcaption></figure>');
  expect(md).toContain('![Strata](https://x.example/s.jpg "Figure 2: the layers")');
  expect(md.split("Figure 2: the layers").length).toBe(2);   // once, not duplicated as loose text
});
