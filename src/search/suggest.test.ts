// Soft completion for the filter language: one dim suggestion for the word
// being typed, accepted with Tab.
import { test, expect } from "bun:test";
import { suggest, complete } from "./suggest";

const ctx = { fields: ["feed", "title", "category", "is"], feeds: ["Daring Fireball", "kottke.org", "Julia Evans"], categories: ["tech", "Design"] };

test("a field name completes to field:", () => {
  expect(suggest("fe", ctx)).toBe("ed:");
  expect(suggest("agents ti", ctx)).toBe("tle:");
  expect(suggest("-ca", ctx)).toBe("tegory:");
  expect(suggest("f", ctx)).toBeNull();          // one letter is too little to guess from
  expect(suggest("federal", ctx)).toBeNull();
  expect(suggest("is", ctx)).toBe(":");
});
test("is: offers the states", () => {
  expect(suggest("is:", ctx)).toBe("unread");
  expect(suggest("is:s", ctx)).toBe("tarred");
  expect(suggest("is:r", ctx)).toBe("ead");
  expect(suggest("is:unread", ctx)).toBeNull();
  expect(suggest("is:x", ctx)).toBeNull();
});
test("feed: and category: complete from the reader's own, to the first word, lower-cased", () => {
  expect(suggest("feed:da", ctx)).toBe("ring");
  expect(suggest("feed:KO", ctx)).toBe("ttke.org");
  expect(suggest("star -feed:ju", ctx)).toBe("lia");
  expect(suggest("from:da", ctx)).toBe("ring");
  expect(suggest("category:de", ctx)).toBe("sign");
  expect(suggest("cat:t", ctx)).toBe("ech");
  expect(suggest("feed:", ctx)).toBeNull();      // no guess without a letter
  expect(suggest("feed:zz", ctx)).toBeNull();
  expect(suggest("title:st", ctx)).toBeNull();   // free text: nothing to offer
});
test("nothing after a space, inside a quoted phrase, or for an empty line", () => {
  expect(suggest("", ctx)).toBeNull();
  expect(suggest("feed:daring ", ctx)).toBeNull();
  expect(suggest('"star fe', ctx)).toBeNull();
  expect(suggest('feed:"da', ctx)).toBeNull();
});
test("a field the screen does not have is not offered", () => {
  expect(suggest("ca", { ...ctx, fields: ["feed", "title", "is"] })).toBeNull();
  expect(suggest("ur", { ...ctx, fields: ["title", "url", "category"] })).toBe("l:");
});
test("complete applies the suggestion, or leaves the line alone", () => {
  expect(complete("agents fe", ctx)).toBe("agents feed:");
  expect(complete("feed:da", ctx)).toBe("feed:daring");
  expect(complete("agents", ctx)).toBe("agents");
});
