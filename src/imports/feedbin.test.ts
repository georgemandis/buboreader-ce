import { test, expect } from "bun:test";
import { feedbinSource } from "./feedbin";
import { ImportAuthError } from "./errors";

// Feedbin's API v2, faked: HTTP Basic with the reader's email and password.
type Route = (url: URL, init: RequestInit) => Response | undefined;
const fake = (routes: Record<string, Route>) => {
  const calls: { url: string; auth: string | null }[] = [];
  const impl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    calls.push({ url: url.pathname + url.search, auth: new Headers(init.headers).get("authorization") });
    const r = routes[url.pathname]?.(url, init);
    return r ?? new Response("not found", { status: 404 });
  }) as unknown as typeof fetch;
  return { impl, calls };
};
const json = (v: unknown, headers: Record<string, string> = {}) => new Response(JSON.stringify(v), { headers: { "Content-Type": "application/json", ...headers } });

const ok = () => fake({
  "/v2/authentication.json": () => json({}),
  "/v2/subscriptions.json": () => json([
    { id: 1, feed_id: 10, title: "Daring Fireball", feed_url: "https://daringfireball.net/feeds/main", site_url: "https://daringfireball.net" },
    { id: 2, feed_id: 11, title: "Kottke", feed_url: "https://feeds.kottke.org/main", site_url: "https://kottke.org" },
  ]),
  "/v2/taggings.json": () => json([{ id: 1, feed_id: 10, name: "Apple" }, { id: 2, feed_id: 10, name: "Daily" }]),
  "/v2/starred_entries.json": () => json([5, 300, 42]),
  "/v2/entries.json": url => json(url.searchParams.get("ids")!.split(",").map(Number).map(id => ({
    id, feed_id: id === 5 ? 99 : 10, title: id === 42 ? null : `Post ${id}`, url: `https://example.com/${id}`, author: "A", content: `<p>${id}</p>`, published: "2024-03-01T12:00:00.000000Z",
  }))),
});

test("subscriptions with their first tag as the category", async () => {
  const f = ok();
  const src = feedbinSource({ email: "me@example.com", password: "pw", fetchImpl: f.impl });
  await src.check();
  expect(await src.subscriptions()).toEqual([
    { url: "https://daringfireball.net/feeds/main", title: "Daring Fireball", siteUrl: "https://daringfireball.net", category: "Apple" },
    { url: "https://feeds.kottke.org/main", title: "Kottke", siteUrl: "https://kottke.org", category: null },
  ]);
  expect(f.calls.every(c => c.auth === `Basic ${btoa("me@example.com:pw")}`)).toBe(true);
  expect(f.calls.every(c => !c.url.includes("pw"))).toBe(true);   // the password travels in the header, never the address
});

test("stars, newest first, with the feed's address where Feedbin follows it", async () => {
  const src = feedbinSource({ email: "me@example.com", password: "pw", fetchImpl: ok().impl });
  await src.subscriptions();
  const stars = await src.starred(10);
  expect(stars.map(s => s.id)).toEqual(["300", "42", "5"]);
  expect(stars[0]).toEqual({ id: "300", url: "https://example.com/300", title: "Post 300", publishedAt: "2024-03-01T12:00:00.000Z", feedUrl: "https://daringfireball.net/feeds/main", content: "<p>300</p>", author: "A" });
  expect(stars.find(s => s.id === "42")!.title).toBe("");          // Feedbin allows a post with no title
  expect(stars.find(s => s.id === "5")!.feedUrl).toBeNull();        // from a feed no longer followed
});

test("entries are asked for at most 100 at a time, and only as many as wanted", async () => {
  const ids = Array.from({ length: 250 }, (_, i) => i + 1);
  const f = fake({ "/v2/starred_entries.json": () => json(ids), "/v2/subscriptions.json": () => json([]), "/v2/entries.json": url => json(url.searchParams.get("ids")!.split(",").map(id => ({ id: Number(id), feed_id: 1, title: "t", url: `https://e/${id}`, content: "", published: null }))) });
  const src = feedbinSource({ email: "e", password: "p", fetchImpl: f.impl });
  const stars = await src.starred(201);
  expect(stars.length).toBe(201);
  const sizes = f.calls.filter(c => c.url.startsWith("/v2/entries.json")).map(c => new URLSearchParams(c.url.split("?")[1]).get("ids")!.split(",").length);
  expect(sizes).toEqual([100, 100, 1]);
});

test("wrong email or password is said plainly", async () => {
  const src = feedbinSource({ email: "me@example.com", password: "nope", fetchImpl: fake({ "/v2/authentication.json": () => new Response("", { status: 401 }) }).impl });
  const err = await src.check().catch(e => e);
  expect(err).toBeInstanceOf(ImportAuthError);
  expect(err.message).toBe("Feedbin did not accept that email and password.");
});
