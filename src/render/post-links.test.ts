import { test, expect } from "bun:test";
import { postLinks, openingWords } from "./post-links";

const POST = "https://kottke.example/26/11/cycling";

test("the off-site links in a post's text, each once, in the order they appear", () => {
  const md = "Someone built [a robot](https://robots.example/laundry) ([via](https://friend.example/)). See also [the robot again](https://robots.example/laundry) and [my archive](https://kottke.example/tag/robots).";
  expect(postLinks(md, POST)).toEqual({ links: [{ url: "https://robots.example/laundry", host: "robots.example", label: "robots.example/laundry" }, { url: "https://friend.example/", host: "friend.example", label: "friend.example" }], skipped: null });
});

test("the post's own site (www or not) and anything that is not a web address are not links to follow", () => {
  const md = "[home](https://www.kottke.example/) [mail](mailto:a@b.example) [rel](/about) [js](javascript:alert(1)) [out](https://www.out.example/x)";
  expect(postLinks(md, POST).links.map(l => l.url)).toEqual(["https://www.out.example/x"]);
});

test("videos, images and files are left out, and said so when they are all there is", () => {
  expect(postLinks("[Patti Smith's Tiny Desk Concert](https://www.youtube.com/watch?v=abc).", POST)).toEqual({ links: [], skipped: "video" });
  expect(postLinks("[short](https://youtu.be/abc) and [vimeo](https://vimeo.com/1)", POST).skipped).toBe("video");
  expect(postLinks("[the report](https://gov.example/report.pdf)", POST)).toEqual({ links: [], skipped: "file" });
  expect(postLinks("![a picture](https://img.example/a.jpg) [bigger](https://img.example/a.PNG?x=1)", POST)).toEqual({ links: [], skipped: "file" });
  // An article beside a video: the article is offered, and nothing is "skipped".
  expect(postLinks("[watch](https://youtube.com/watch?v=1) and [read](https://mag.example/piece)", POST)).toMatchObject({ links: [{ url: "https://mag.example/piece", host: "mag.example" }], skipped: null });
});

test("image addresses are never links to follow; a linked image's target is", () => {
  expect(postLinks("[![thumb](https://img.example/t.jpg)](https://mag.example/piece)", POST).links.map(l => l.url)).toEqual(["https://mag.example/piece"]);
});

test("at most nine, and none at all is simply none", () => {
  const md = Array.from({ length: 12 }, (_, i) => `[l${i}](https://s${i}.example/)`).join(" ");
  expect(postLinks(md, POST).links.length).toBe(9);
  expect(postLinks("Just words.", POST)).toEqual({ links: [], skipped: null });
  expect(postLinks("[x](https://out.example/)", null).links.map(l => l.url)).toEqual(["https://out.example/"]);   // no address of its own: every web link is off-site
});

test("the opening words of a post, without Markdown's punctuation or link addresses", () => {
  expect(openingWords("**Cycling Art**, [Energy](https://x.example/e), and Locomotion: A Series of Remarks on the Development of Bicycles, Tricycles, and more besides", 12))
    .toBe("Cycling Art, Energy, and Locomotion: A Series of Remarks on the Development");
  expect(openingWords("", 12)).toBe("");
});

// Found by review, 2026-11-27.
test("hostile text cannot make this slow: it runs where every reader shares the processor", () => {
  const timed = (md: string) => { const t = performance.now(); postLinks(md, POST); return performance.now() - t; };
  expect(timed("[ " + "![a](https://i.example/a.png) ".repeat(40))).toBeLessThan(100);     // was 2^N: 26 images took 16 s
  expect(timed("[".repeat(20000))).toBeLessThan(100);                                        // was quadratic: 5 s
  expect(timed("[x](".repeat(5000))).toBeLessThan(100);
  expect(timed("[a](https://s.example/" + "(".repeat(5000))).toBeLessThan(100);
  expect(timed(("[l](https://s.example/p) ").repeat(20000))).toBeLessThan(200);              // long but honest
});

test("an address with parentheses is read whole, escaped or not", () => {
  expect(postLinks("[Foo](https://en.wikipedia.example/wiki/Foo_\\(bar\\)) is nice", POST).links[0]!.url).toBe("https://en.wikipedia.example/wiki/Foo_(bar)");
  expect(postLinks("[Foo](https://en.wikipedia.example/wiki/Foo_(bar)) is nice", POST).links[0]!.url).toBe("https://en.wikipedia.example/wiki/Foo_(bar)");
  expect(postLinks("[t](<https://s.example/a b>) and [u](https://t.example/x 'a title')", POST).links.map(l => l.url)).toEqual(["https://s.example/a%20b", "https://t.example/x"]);
});

test("each choice says the site and enough of the path to tell two links to one site apart; a #fragment is the same page", () => {
  const md = "[one](https://mag.example/2026/essay-one) [two](https://mag.example/2026/essay-two#part) [two again](https://mag.example/2026/essay-two)";
  expect(postLinks(md, POST).links).toEqual([
    { url: "https://mag.example/2026/essay-one", host: "mag.example", label: "mag.example/2026/essay-one" },
    { url: "https://mag.example/2026/essay-two#part", host: "mag.example", label: "mag.example/2026/essay-two" },
  ]);
  const long = postLinks(`[x](https://very-long-host-name.example/${"segment/".repeat(30)}end)`, POST).links[0]!;
  expect(long.label.length).toBeLessThanOrEqual(60);
  expect(long.label.endsWith("…")).toBe(true);
  expect(postLinks("[home](https://mag.example/)", POST).links[0]!.label).toBe("mag.example");
});

test("an address carrying a username or password is never followed", () => {
  expect(postLinks("[x](https://user:secret@site.example/private) [y](https://ok.example/)", POST).links.map(l => l.host)).toEqual(["ok.example"]);
});

test("youtube-nocookie is video too", () => {
  expect(postLinks("[v](https://www.youtube-nocookie.com/embed/abc)", POST)).toEqual({ links: [], skipped: "video" });
});

test("addresses that are plainly not on the public internet are never offered", () => {
  const md = "[a](http://127.0.0.1:8080/x) [b](http://169.254.169.254/latest) [c](http://localhost/manage) [d](http://nas.local/) [e](http://10.0.0.5/) [f](http://[::1]/) [g](http://intranet/) [ok](https://ok.example/p)";
  expect(postLinks(md, POST).links.map(l => l.host)).toEqual(["ok.example"]);
});
