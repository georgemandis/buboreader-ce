// FetchResult carries the HTTP status and a parsed Retry-After so the outcome
// helper can classify failures and honour rate limits. Served by a local server.
import { test, expect, afterAll } from "bun:test";
import { fetchFeed, parseRetryAfter } from "./fetcher";

const server = Bun.serve({ port: 0, fetch(req) {
  const p = new URL(req.url).pathname;
  if (p === "/429") return new Response("slow down", { status: 429, headers: { "Retry-After": "120" } });
  if (p === "/429-date") return new Response("", { status: 429, headers: { "Retry-After": new Date(Date.now() + 90_000).toUTCString() } });
  if (p === "/429-past") return new Response("", { status: 429, headers: { "Retry-After": "Wed, 21 Oct 2015 07:28:00 GMT" } });
  if (p === "/404") return new Response("", { status: 404 });
  if (p === "/html") return new Response("<html><body>hi</body></html>", { headers: { "content-type": "text/html" } });
  return new Response(`<rss version="2.0"><channel><title>T</title><item><title>a</title><guid>1</guid></item></channel></rss>`, { headers: { "content-type": "application/rss+xml" } });
} });
afterAll(() => server.stop(true));
const base = `http://127.0.0.1:${server.port}`;

test("a 429 carries status and Retry-After in seconds", async () => {
  const r = await fetchFeed(`${base}/429`);
  expect(r.error).toBe("HTTP 429"); expect(r.status).toBe(429); expect(r.retryAfterSeconds).toBe(120);
});
test("a Retry-After date becomes seconds from now", async () => {
  const r = await fetchFeed(`${base}/429-date`);
  expect(r.retryAfterSeconds).toBeGreaterThan(80); expect(r.retryAfterSeconds).toBeLessThanOrEqual(90);
});
test("a Retry-After in the past is null", async () => {   // Review Focus 1
  expect((await fetchFeed(`${base}/429-past`)).retryAfterSeconds).toBeNull();
});
test("parseRetryAfter: digits, future dates, and junk", () => {
  const now = new Date("2026-11-22T12:00:00Z");
  expect(parseRetryAfter("30", now)).toBe(30);
  expect(parseRetryAfter("Sun, 22 Nov 2026 12:01:00 GMT", now)).toBe(60);
  expect(parseRetryAfter("yesterday", now)).toBeNull();
  expect(parseRetryAfter(null, now)).toBeNull();
  expect(parseRetryAfter("-5", now)).toBeNull();
});
test("a 404 has status and no Retry-After", async () => {
  const r = await fetchFeed(`${base}/404`); expect(r.status).toBe(404); expect(r.retryAfterSeconds).toBeNull();
});
test("HTML that is not a feed has status 200 and a parse error", async () => {
  const r = await fetchFeed(`${base}/html`); expect(r.status).toBe(200); expect(r.error).toBeTruthy(); expect(r.feed).toBeNull();
});
test("a good feed has status 200 and no error", async () => {
  const r = await fetchFeed(`${base}/ok`); expect(r.status).toBe(200); expect(r.error).toBeNull(); expect(r.retryAfterSeconds).toBeNull();
});
test("a dead port has no status", async () => {
  const r = await fetchFeed("http://127.0.0.1:1/feed"); expect(r.status).toBeNull(); expect(r.error).toBeTruthy();
});
test("parseRetryAfter: zero and negative integers are null", () => {
  expect(parseRetryAfter("0")).toBeNull();
  expect(parseRetryAfter("-1")).toBeNull();
  expect(parseRetryAfter("1")).toBe(1);
});
