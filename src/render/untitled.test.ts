import { test, expect } from "bun:test";
import { postTitle, plainText, UNTITLED } from "./untitled";

test("a real title always wins, in either mode", () => {
  expect(postTitle({ title: "Hello", summary: "Body" }, "label")).toBe("Hello");
  expect(postTitle({ title: "Hello", summary: "Body" }, "text")).toBe("Hello");
});
test("no title: the label by default, the start of the text when asked", () => {
  for (const title of ["", "   ", null, undefined, UNTITLED]) {
    expect(postTitle({ title, summary: "A short note." }, "label")).toBe("(untitled)");
    expect(postTitle({ title, summary: "A short note." }, "text")).toBe("A short note.");
  }
});
test("the text is cut at a word, at most 60 characters, with an ellipsis", () => {
  const long = "Experimenting in stereo photography and I write an app to create old-fashioned stereoscopic cards.";
  const t = postTitle({ title: "", summary: long }, "text");
  expect(t).toBe("Experimenting in stereo photography and I write an app to…");
  expect(t.length).toBeLessThanOrEqual(60);
  expect(postTitle({ title: "", summary: "x".repeat(200) }, "text")).toBe("x".repeat(59) + "…");   // no space to cut at
});
test("the text comes from the summary, else the content, as plain text; nothing to show falls back to the label", () => {
  expect(postTitle({ title: "", summary: "", content: "<p>Tom &amp; Jerry&#39;s <b>day</b>&nbsp;out</p><script>x()</script>" }, "text")).toBe("Tom & Jerry's day out");
  expect(postTitle({ title: "", summary: "<img src='a.png'>", content: "" }, "text")).toBe("(untitled)");
  expect(postTitle({ title: "" }, "text")).toBe("(untitled)");
  expect(plainText("a\n\n  b&hellip; &unknown; &#x41;")).toBe("a b… &unknown; A");
});
