import { test, expect, describe } from "bun:test";
import { matchesQuery, filterPosts, parseFilter, matchesFilter } from "./post-filter";
import type { PostWithState } from "../types";

const post = (id: number, title: string, feedTitle: string, extra: Partial<PostWithState> = {}): PostWithState =>
  ({ id, title, feedTitle, read: 0, starred: 0, ...extra } as unknown as PostWithState);

describe("matchesQuery", () => {
  test("matches a case-insensitive substring", () => {
    expect(matchesQuery("iphone", "The iPhone Duo")).toBe(true);
    expect(matchesQuery("DUO", "The iPhone Duo")).toBe(true);
  });
  test("does not match scattered letters (not fzf-style)", () => {
    expect(matchesQuery("iphone", "Mary Cassatt: The Impressionist Who Painted The Mind")).toBe(false);
    expect(matchesQuery("drng", "Daring Fireball")).toBe(false);
  });
  test("space-separated terms must all appear, in any order", () => {
    expect(matchesQuery("duo iphone", "The iPhone Duo")).toBe(true);
    expect(matchesQuery("duo pixel", "The iPhone Duo")).toBe(false);
  });
  test("empty query matches everything", () => {
    expect(matchesQuery("", "anything")).toBe(true);
  });
});

describe("filterPosts", () => {
  const posts = [
    post(1, "Apple Q2 Results", "Daring Fireball"),
    post(2, "Soft-launching Little Irons", "George Mandis"),
    post(3, "The iPhone Duo", "Daring Fireball"),
    post(4, "Mary Cassatt: The Impressionist Who Painted The Mind", "kottke.org"),
  ];
  test("empty query returns the same list", () => {
    expect(filterPosts(posts, "")).toEqual(posts);
    expect(filterPosts(posts, "   ")).toEqual(posts);
  });
  test("matches against title as a substring only", () => {
    expect(filterPosts(posts, "iphone").map(p => p.id)).toEqual([3]);
  });
  test("matches against feed title", () => {
    expect(filterPosts(posts, "mandis").map(p => p.id)).toEqual([2]);
  });
  test("terms may span title and feed title", () => {
    expect(filterPosts(posts, "duo daring").map(p => p.id)).toEqual([3]);
  });
  test("preserves original order", () => {
    expect(filterPosts(posts, "daring").map(p => p.id)).toEqual([1, 3]);
  });
});

describe("filter language (parseFilter)", () => {
  test("plain terms, -negation, field:value, quoted phrases and -\"quoted\"", () => {
    expect(parseFilter('agents -spam feed:kottke "star wars" -"prime day" is:starred')).toEqual([
      { negate: false, field: null, value: "agents" },
      { negate: true, field: null, value: "spam" },
      { negate: false, field: "feed", value: "kottke" },
      { negate: false, field: null, value: "star wars" },
      { negate: true, field: null, value: "prime day" },
      { negate: false, field: "is", value: "starred" },
    ]);
  });
  test("field with a quoted value, and an unterminated quote runs to the end", () => {
    expect(parseFilter('feed:"daring fireball" "open quote')).toEqual([
      { negate: false, field: "feed", value: "daring fireball" },
      { negate: false, field: null, value: "open quote" },
    ]);
  });
  test("a lone dash or empty quotes are ignored; case is folded", () => {
    expect(parseFilter('- "" APPLE')).toEqual([{ negate: false, field: null, value: "apple" }]);
  });
  test("URLs are not mistaken for field prefixes", () => {
    expect(parseFilter("https://kottke.org")).toEqual([{ negate: false, field: null, value: "https://kottke.org" }]);
  });
});

describe("matchesQuery with the filter language", () => {
  test("-term excludes", () => {
    expect(matchesQuery("-agents", "AI agents are here")).toBe(false);
    expect(matchesQuery("-agents", "Cats are here")).toBe(true);
    expect(matchesQuery("ai -agents", "AI agents are here")).toBe(false);
    expect(matchesQuery("ai -agents", "AI cats are here")).toBe(true);
  });
  test("quoted phrases match as a whole, including the space", () => {
    expect(matchesQuery('"star wars"', "Star Wars: The Radio Drama")).toBe(true);
    expect(matchesQuery('"star wars"', "Stars at war")).toBe(false);
  });
  test("an unknown field is treated as literal text", () => {
    expect(matchesQuery("foo:bar", "about foo:bar here")).toBe(true);
    expect(matchesQuery("foo:bar", "about foo bar here")).toBe(false);
  });
});

describe("filterPosts with fields and flags", () => {
  const posts = [
    post(1, "Apple Q2 Results", "Daring Fireball", { read: 1 }),
    post(2, "Soft-launching Little Irons", "George Mandis", { starred: 1 }),
    post(3, "The iPhone Duo", "Daring Fireball"),
    post(4, "Mary Cassatt: The Impressionist Who Painted The Mind", "kottke.org"),
  ];
  const ids = (q: string) => filterPosts(posts, q).map(p => p.id);
  test("feed: restricts to the feed title", () => {
    expect(ids("feed:daring")).toEqual([1, 3]);
    expect(ids("title:daring")).toEqual([]);
  });
  test("negation combines with fields", () => {
    expect(ids("feed:daring -apple")).toEqual([3]);
    expect(ids("-feed:daring")).toEqual([2, 4]);
  });
  test("is:unread / is:read / is:starred use the post state", () => {
    expect(ids("is:read")).toEqual([1]);
    expect(ids("is:unread")).toEqual([2, 3, 4]);
    expect(ids("is:starred")).toEqual([2]);
    expect(ids("-is:starred feed:mandis")).toEqual([]);
  });
  test("a purely negative query keeps everything else", () => {
    expect(ids("-mind")).toEqual([1, 2, 3]);
  });
});

describe("matchesFilter for other screens (feeds)", () => {
  const feed = { text: "Daring Fireball https://daringfireball.net/feeds/main tech", fields: { title: "Daring Fireball", url: "https://daringfireball.net/feeds/main", category: "tech" } };
  test("category: and url: fields work, cat: is an alias", () => {
    expect(matchesFilter(parseFilter("category:tech"), feed)).toBe(true);
    expect(matchesFilter(parseFilter("cat:tech"), feed)).toBe(true);
    expect(matchesFilter(parseFilter("url:daringfireball"), feed)).toBe(true);
    expect(matchesFilter(parseFilter("url:kottke"), feed)).toBe(false);
  });
});
