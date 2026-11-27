import { test, expect, describe } from "bun:test";
import { extractImages, resolveImageUrl, replaceImagesWithPlaceholders } from "./images";

describe("resolveImageUrl", () => {
  test("resolves relative and protocol-relative URLs against the post link", () => {
    expect(resolveImageUrl("/media/a.jpg", "https://george.mand.is/2026/10/post/")).toBe("https://george.mand.is/media/a.jpg");
    expect(resolveImageUrl("img/b.png", "https://example.com/blog/post")).toBe("https://example.com/blog/img/b.png");
    expect(resolveImageUrl("//cdn.example.com/c.gif", "https://example.com/x")).toBe("https://cdn.example.com/c.gif");
    expect(resolveImageUrl("https://abs.example.com/d.webp", "https://example.com/x")).toBe("https://abs.example.com/d.webp");
  });
  test("returns the input when it cannot be resolved", () => {
    expect(resolveImageUrl("/media/a.jpg", "")).toBe("/media/a.jpg");
  });
});

describe("extractImages", () => {
  test("lists markdown images in order with alt text and absolute URLs", () => {
    const md = "Intro\n\n![A cross-section of strata](/media/strata.jpg)\n\ntext ![](https://x.example/y.png) more\n";
    expect(extractImages(md, "https://george.mand.is/p/")).toEqual([
      { alt: "A cross-section of strata", url: "https://george.mand.is/media/strata.jpg" },
      { alt: "", url: "https://x.example/y.png" },
    ]);
  });
});

describe("captions", () => {
  test("a markdown title becomes the image's caption", () => {
    expect(extractImages('![Strata](/s.jpg "Figure 2: the layers")', "https://x.example/")).toEqual([{ alt: "Strata", url: "https://x.example/s.jpg", caption: "Figure 2: the layers" }]);
  });
});

describe("replaceImagesWithPlaceholders", () => {
  test("replaces image syntax with a numbered placeholder line keeping the alt text", () => {
    const md = "Intro\n\n![A cross-section of strata](/media/strata.jpg)\n\nAfter";
    const out = replaceImagesWithPlaceholders(md, "https://george.mand.is/p/");
    expect(out).not.toContain("![");
    expect(out).toContain("[image 1: A cross-section of strata]");
    expect(out).toContain("https://george.mand.is/media/strata.jpg");
  });
  test("uses a generic label when there is no alt text", () => {
    expect(replaceImagesWithPlaceholders("![](https://x/y.png)", "")).toContain("[image 1]");
  });
});
