import { test, expect } from "bun:test";
import { minifluxSource } from "./miniflux";
import { ImportAuthError } from "./errors";

// Miniflux's own REST API (/v1), faked: an API key, or username and password.
const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "Content-Type": "application/json" } });
const TOTAL = 5;
function server() {
  const calls: { path: string; token: string | null; auth: string | null }[] = [];
  const impl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input)); const h = new Headers(init.headers);
    calls.push({ path: url.pathname + url.search, token: h.get("x-auth-token"), auth: h.get("authorization") });
    if (h.get("x-auth-token") !== "KEY" && h.get("authorization") !== `Basic ${btoa("me:pw")}`) return new Response(JSON.stringify({ error_message: "Access Unauthorized" }), { status: 401 });
    if (url.pathname === "/rss/v1/me") return json({ id: 1, username: "me" });
    if (url.pathname === "/rss/v1/feeds") return json([{ id: 7, title: "Kottke", feed_url: "https://feeds.kottke.org/main", site_url: "https://kottke.org", category: { title: "Culture" } }, { id: 8, title: "All", feed_url: "https://all.example/rss", site_url: "", category: { title: "All" } }]);
    if (url.pathname === "/rss/v1/entries") {
      const limit = Number(url.searchParams.get("limit")), offset = Number(url.searchParams.get("offset"));
      const entries = Array.from({ length: TOTAL }, (_, i) => ({ id: 100 - i, url: `https://e.example/${i}`, title: `E${i}`, published_at: "2025-01-02T03:04:05Z", content: `<p>${i}</p>`, author: "", feed: { feed_url: "https://feeds.kottke.org/main" } })).slice(offset, offset + limit);
      return json({ total: TOTAL, entries });
    }
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test("an API key, feeds with their category ('All' is Miniflux's default, so none), and stars page by page", async () => {
  const s = server();
  const src = minifluxSource({ base: "https://reader.example.com/rss/", apiKey: "KEY", fetchImpl: s.impl, page: 2 });
  await src.check();
  expect(await src.subscriptions()).toEqual([
    { url: "https://feeds.kottke.org/main", title: "Kottke", siteUrl: "https://kottke.org", category: "Culture" },
    { url: "https://all.example/rss", title: "All", siteUrl: null, category: null },
  ]);
  const stars = await src.starred(4);
  expect(stars.map(x => x.title)).toEqual(["E0", "E1", "E2", "E3"]);
  expect(stars[0]).toEqual({ id: "100", url: "https://e.example/0", title: "E0", publishedAt: "2025-01-02T03:04:05.000Z", feedUrl: "https://feeds.kottke.org/main", content: "<p>0</p>", author: null });
  const entryCalls = s.calls.filter(c => c.path.startsWith("/rss/v1/entries"));
  expect(entryCalls.map(c => new URL("http://x" + c.path).searchParams.get("offset"))).toEqual(["0", "2"]);
  expect(entryCalls.every(c => /starred=true/.test(c.path) && /direction=desc/.test(c.path))).toBe(true);
});

test("username and password work too", async () => {
  const src = minifluxSource({ base: "https://reader.example.com/rss", username: "me", password: "pw", fetchImpl: server().impl });
  await src.check();
  expect((await src.starred(100)).length).toBe(TOTAL);
});

test("a refused key is said plainly", async () => {
  const err = await minifluxSource({ base: "https://reader.example.com/rss", apiKey: "WRONG", fetchImpl: server().impl }).check().catch(e => e);
  expect(err).toBeInstanceOf(ImportAuthError);
  expect(err.message).toBe("Miniflux did not accept that API key or password. Make an API key under Settings → API Keys.");
});
