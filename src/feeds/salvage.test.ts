import { test, expect, afterAll } from "bun:test";
import { salvageTruncated } from "./salvage";
import { fetchFeed } from "./fetcher";

const item = (n: number) => `<item><title>Post ${n}</title><link>https://blog.example/${n}</link><guid>https://blog.example/${n}</guid><pubDate>Mon, 0${n} Aug 2024 12:00:00 GMT</pubDate><description>Body ${n}</description></item>\n`;
const HEAD = `<?xml version="1.0" encoding="UTF-8"?>\n<rss version="2.0"><channel><title>Cut Off Blog</title><link>https://blog.example</link>\n`;
// The file ends inside the third item's pubDate, as a truncated upload does.
const CUT_RSS = HEAD + item(1) + item(2) + `<item><title>Post 3</title><link>https://blog.example/3</link><pubDate>Wed, 08 May 2`;
const CUT_ATOM = `<feed xmlns="http://www.w3.org/2005/Atom"><title>Cut Atom</title><entry><title>One</title><id>urn:1</id><updated>2024-08-05T12:00:00Z</updated></entry><entry><title>Tw`;

test("a cut-off RSS file is cut back to its last complete item and closed", () => {
  const fixed = salvageTruncated(CUT_RSS)!;
  expect(fixed.endsWith("</item>\n</channel></rss>")).toBe(true);
  expect(fixed).toContain("Post 2"); expect(fixed).not.toContain("Post 3");
});
test("Atom and RSS 1.0 close with their own root", () => {
  expect(salvageTruncated(CUT_ATOM)!.endsWith("</entry>\n</feed>")).toBe(true);
  expect(salvageTruncated(`<rdf:RDF xmlns:rdf="x"><channel><title>T</title></channel><item><title>a</title></item><item><ti`)!.endsWith("</item>\n</rdf:RDF>")).toBe(true);
});
test("nothing is salvaged without one complete item, from a document that closes, or from something that is not a feed", () => {
  expect(salvageTruncated(HEAD + `<item><title>Post 1</ti`)).toBeNull();
  expect(salvageTruncated(HEAD + item(1) + `<item><title>bad & worse</title></item></channel></rss>`)).toBeNull();   // malformed, not cut off
  expect(salvageTruncated("<html><body>hi</body></html>")).toBeNull();
  expect(salvageTruncated("")).toBeNull();
});

const server = Bun.serve({ port: 0, fetch(req) {
  const p = new URL(req.url).pathname;
  if (p === "/cut") return new Response(CUT_RSS, { headers: { "content-type": "text/xml", etag: '"abc"' } });
  if (p === "/cut-atom") return new Response(CUT_ATOM, { headers: { "content-type": "application/atom+xml" } });
  if (p === "/cut-empty") return new Response(HEAD + `<item><title>Post 1</ti`, { headers: { "content-type": "text/xml" } });
  if (p === "/not-a-feed") return new Response("<html><body><p>Not found", { headers: { "content-type": "text/html" } });
  return new Response(HEAD + item(1) + "</channel></rss>", { headers: { "content-type": "text/xml" } });
} });
afterAll(() => server.stop(true));
const base = `http://127.0.0.1:${server.port}`;

test("fetchFeed keeps the complete posts of a cut-off feed and says the result is partial", async () => {
  const r = await fetchFeed(`${base}/cut`);
  expect(r.error).toBeNull();
  expect(r.feed?.title).toBe("Cut Off Blog");
  expect(r.feed?.items.map(i => i.title)).toEqual(["Post 1", "Post 2"]);
  expect(r.partial).toBe(true);
  expect(r.etag).toBe('"abc"');
  const atom = await fetchFeed(`${base}/cut-atom`);
  expect(atom.feed?.items.map(i => i.title)).toEqual(["One"]); expect(atom.partial).toBe(true);
});
test("a whole feed is not marked partial; a cut-off feed with no complete post, and a page that is not a feed, still fail with the parser's error", async () => {
  const ok = await fetchFeed(`${base}/ok`);
  expect(ok.feed?.items.length).toBe(1); expect(ok.partial).toBeUndefined();
  for (const path of ["/cut-empty", "/not-a-feed"]) {
    const r = await fetchFeed(`${base}${path}`);
    expect(r.feed).toBeNull(); expect(r.error).toBeTruthy(); expect(r.status).toBe(200);
  }
});
