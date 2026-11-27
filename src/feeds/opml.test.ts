import { describe, it, expect } from "bun:test";
import { parseOpml, generateOpml } from "./opml";

describe("opml", () => {
  it("parses flat OPML", () => {
    const xml = `<?xml version="1.0"?>
    <opml version="2.0">
      <body>
        <outline text="Example" xmlUrl="https://example.com/feed.xml" htmlUrl="https://example.com" />
      </body>
    </opml>`;

    const feeds = parseOpml(xml);
    expect(feeds).toHaveLength(1);
    expect(feeds[0].url).toBe("https://example.com/feed.xml");
    expect(feeds[0].title).toBe("Example");
    expect(feeds[0].siteUrl).toBe("https://example.com");
    expect(feeds[0].category).toBe("uncategorized");
  });

  it("parses nested OPML with categories", () => {
    const xml = `<?xml version="1.0"?>
    <opml version="2.0">
      <body>
        <outline text="Tech">
          <outline text="Hacker News" xmlUrl="https://hn.com/rss" />
        </outline>
        <outline text="Blog" xmlUrl="https://blog.com/feed" />
      </body>
    </opml>`;

    const feeds = parseOpml(xml);
    expect(feeds).toHaveLength(2);
    expect(feeds[0].category).toBe("Tech");
    expect(feeds[1].category).toBe("uncategorized");
  });

  it("generates valid OPML", () => {
    const feeds = [
      { url: "https://a.com/feed", title: "A", siteUrl: "https://a.com", category: "tech" },
      { url: "https://b.com/feed", title: "B", siteUrl: "https://b.com", category: "tech" },
      { url: "https://c.com/feed", title: "C", siteUrl: null, category: "uncategorized" },
    ];

    const xml = generateOpml(feeds);
    expect(xml).toContain('xmlUrl="https://a.com/feed"');
    expect(xml).toContain('<outline text="tech">');
    // Uncategorized should be at top level
    expect(xml).toContain('text="C"');
  });

  it("roundtrips through parse and generate", () => {
    const original = [
      { url: "https://example.com/feed", title: "Example", siteUrl: "https://example.com", category: "blogs" },
    ];
    const xml = generateOpml(original);
    const parsed = parseOpml(xml);
    expect(parsed[0].url).toBe(original[0].url);
    expect(parsed[0].title).toBe(original[0].title);
    expect(parsed[0].category).toBe(original[0].category);
  });
});

// Exports from other readers do not all look alike: some are one long line,
// some wrap attributes, some use single quotes, some nest folders.
import { test as t2, expect as e2 } from "bun:test";
import { parseOpml as parse2 } from "./opml";

t2("a document written on one line keeps every feed and its folder", () => {
  const xml = `<?xml version="1.0"?><opml version="2.0"><body><outline text="Tech"><outline type="rss" text="One" xmlUrl="https://one.example/feed" htmlUrl="https://one.example/"/><outline type="rss" text="Two" xmlUrl="https://two.example/feed"/></outline><outline type="rss" text="Loose" xmlUrl="https://loose.example/feed"/></body></opml>`;
  e2(parse2(xml)).toEqual([
    { url: "https://one.example/feed", title: "One", siteUrl: "https://one.example/", category: "Tech" },
    { url: "https://two.example/feed", title: "Two", siteUrl: null, category: "Tech" },
    { url: "https://loose.example/feed", title: "Loose", siteUrl: null, category: "uncategorized" },
  ]);
});

t2("attributes may wrap across lines, use single quotes, and come in any order", () => {
  const xml = `<opml><body>
    <outline
        xmlUrl='https://a.example/feed?x=1&amp;y=2'
        type="rss"
        title='Title &amp; more'
        text="Text wins" />
    <outline title="Only a title" xmlUrl="https://b.example/feed"></outline>
  </body></opml>`;
  e2(parse2(xml)).toEqual([
    { url: "https://a.example/feed?x=1&y=2", title: "Text wins", siteUrl: null, category: "uncategorized" },
    { url: "https://b.example/feed", title: "Only a title", siteUrl: null, category: "uncategorized" },
  ]);
});

t2("nested folders: a feed takes the folder it sits in, and leaving a folder returns to the one outside", () => {
  const xml = `<opml><body>
    <outline text="News">
      <outline text="Local">
        <outline text="Town" xmlUrl="https://town.example/rss"/>
      </outline>
      <outline text="World" xmlUrl="https://world.example/rss"/>
    </outline>
    <outline text="After" xmlUrl="https://after.example/rss"/>
  </body></opml>`;
  e2(parse2(xml).map(f => `${f.title}:${f.category}`)).toEqual(["Town:Local", "World:News", "After:uncategorized"]);
});

t2("entities are decoded, a feed with no name is named by its address, and junk gives nothing", () => {
  e2(parse2(`<opml><body><outline text="Tom &amp; Jerry&apos;s &#8220;feed&#8221; &lt;3" xmlUrl="https://tj.example/rss"/><outline xmlUrl="https://bare.example/rss"/></body></opml>`)).toEqual([
    { url: "https://tj.example/rss", title: "Tom & Jerry's “feed” <3", siteUrl: null, category: "uncategorized" },
    { url: "https://bare.example/rss", title: "https://bare.example/rss", siteUrl: null, category: "uncategorized" },
  ]);
  e2(parse2("not xml at all")).toEqual([]); e2(parse2("")).toEqual([]);
  e2(parse2(`<opml><body><outline text="commented"><!-- <outline xmlUrl="https://hidden.example/rss"/> --></outline></body></opml>`)).toEqual([]);
});
