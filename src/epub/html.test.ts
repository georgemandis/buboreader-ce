import { test, expect } from "bun:test";
import { buildHtml } from "./html";
import type { PostWithState } from "../types";

function post(overrides: Partial<PostWithState>): PostWithState {
  return { id: 1, feedId: 1, guid: "g", title: "A Post", link: "https://f.com/p", content: "<p>Hello</p>", summary: "", pubDate: "2026-07-03T10:00:00", author: "", imageUrl: null, read: 0, starred: 0, feedTitle: "Feed", category: "uncategorized", ...overrides } as PostWithState;
}

test("buildHtml keeps remote images, strips scripts, and frames every post", () => {
  const html = buildHtml([post({ title: "T", content: '<p>x</p><img src="https://i.example/a.png" alt="a"><script>1</script>' }), post({ id: 2, guid: "h", title: "U", feedTitle: "Other" })], { title: "Digest" });
  expect(html.startsWith("<!doctype html>")).toBe(true);
  expect(html).toContain('src="https://i.example/a.png"'); expect(html).not.toContain("<script");
  expect(html).toContain("<h1>Digest</h1>"); expect(html).toContain("<h2>T</h2>"); expect(html).toContain("<h2>U</h2>");
  expect(html.match(/<article/g)?.length).toBe(2);
  expect(html).toContain("Feed · 2026-07-03");
});
test("relative image URLs are resolved against the post link", () => {
  const html = buildHtml([post({ link: "https://f.com/posts/1", content: '<img src="/img/a.png" alt="a">' })], { title: "D" });
  expect(html).toContain('src="https://f.com/img/a.png"');
});

test("hostile feed HTML cannot run script or redirect when the export is opened in a browser", () => {
  const hostile = '<p>hi</p><img src="https://i.example/a.png" onerror="alert(1)"><a href="javascript:alert(2)">x</a><svg onload="alert(3)"></svg><meta http-equiv="refresh" content="0;url=https://evil.example"><link rel="stylesheet" href="https://evil.example/x.css"><base href="https://evil.example/">';
  const html = buildHtml([post({ content: hostile })], { title: "D" });
  expect(html).not.toMatch(/onerror|onload|javascript:/i);
  expect(html).not.toContain("http-equiv=\"refresh\""); expect(html).not.toContain("<link"); expect(html).not.toContain("<base");
  expect(html).toContain('http-equiv="Content-Security-Policy"');
  expect(html.indexOf("Content-Security-Policy")).toBeLessThan(html.indexOf("<title>"));
  expect(html).toContain('src="https://i.example/a.png"');   // ordinary images survive
});
