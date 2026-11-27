import { test, expect } from "bun:test";
import { greaderSource, GREADER_SERVICES } from "./greader";
import { ImportAuthError, ImportServiceError } from "./errors";

// The Google Reader API, as FreshRSS, The Old Reader and BazQux speak it, faked.
const json = (v: unknown) => new Response(JSON.stringify(v), { headers: { "Content-Type": "application/json" } });
const BASE = "https://rss.example.com/api/greader.php";
const IDS = Array.from({ length: 7 }, (_, i) => String(1000 + i));

function server(opts: { login?: (form: URLSearchParams) => Response } = {}) {
  const calls: { method: string; path: string; auth: string | null; body: string }[] = [];
  const impl = (async (input: string, init: RequestInit = {}) => {
    const url = new URL(String(input));
    const body = typeof init.body === "string" ? init.body : "";
    calls.push({ method: init.method ?? "GET", path: url.pathname.replace("/api/greader.php", "") + url.search, auth: new Headers(init.headers).get("authorization"), body });
    const path = url.pathname.replace("/api/greader.php", "");
    if (path === "/accounts/ClientLogin") return opts.login ? opts.login(new URLSearchParams(body)) : new Response("SID=x\nLSID=null\nAuth=me/abc123\n");
    if (new Headers(init.headers).get("authorization") !== "GoogleLogin auth=me/abc123") return new Response("Unauthorized!", { status: 401 });
    if (url.searchParams.get("output") !== "json") return new Response("", { status: 501 });
    if (path === "/reader/api/0/subscription/list") return json({ subscriptions: [
      { id: "feed/12", title: "Daring Fireball", url: "https://daringfireball.net/feeds/main", htmlUrl: "https://daringfireball.net", categories: [{ id: "user/-/label/Apple", label: "Apple" }] },
      { id: "feed/13", title: "No folder", url: "https://nofolder.example/rss", htmlUrl: "", categories: [] },
    ] });
    if (path === "/reader/api/0/stream/items/ids") {
      const c = Number(url.searchParams.get("c") ?? 0), n = Number(url.searchParams.get("n"));
      const page = IDS.slice(c, c + n);
      return json({ itemRefs: page.map(id => ({ id })), ...(c + n < IDS.length ? { continuation: String(c + n) } : {}) });
    }
    if (path === "/reader/api/0/stream/items/contents") {
      const ids = new URLSearchParams(body).getAll("i");
      return json({ items: ids.map(id => ({ id: `tag:google.com,2005:reader/item/${Number(id).toString(16).padStart(16, "0")}`, title: `Post ${id}`, published: 1700000000, canonical: [{ href: `https://example.com/${id}` }], summary: { content: `<p>${id}</p>` }, author: "A", origin: { streamId: "feed/12", title: "Daring Fireball", htmlUrl: "https://daringfireball.net", ...(id === "1006" ? {} : { feedUrl: "https://daringfireball.net/feeds/main" }) } })) });
    }
    return new Response("", { status: 404 });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

test("logs in with ClientLogin, then reads with the token it gave", async () => {
  const s = server();
  const src = greaderSource({ service: GREADER_SERVICES.freshrss, base: BASE, username: "me", password: "api-pw", fetchImpl: s.impl });
  await src.check();
  const login = s.calls[0]!;
  expect(login.method).toBe("POST");
  expect(new URLSearchParams(login.body).get("Email")).toBe("me");
  expect(new URLSearchParams(login.body).get("Passwd")).toBe("api-pw");
  expect(s.calls.every(c => !c.path.includes("api-pw"))).toBe(true);   // never in an address
  expect(await src.subscriptions()).toEqual([
    { url: "https://daringfireball.net/feeds/main", title: "Daring Fireball", siteUrl: "https://daringfireball.net", category: "Apple" },
    { url: "https://nofolder.example/rss", title: "No folder", siteUrl: null, category: null },
  ]);
});

test("stars: ids page by page, then contents in batches, each with its feed's address", async () => {
  const s = server();
  const src = greaderSource({ service: GREADER_SERVICES.freshrss, base: BASE, username: "me", password: "api-pw", fetchImpl: s.impl, idsPage: 3, contentsBatch: 4 });
  const stars = await src.starred(6);
  expect(stars.map(x => x.url)).toEqual(IDS.slice(0, 6).map(id => `https://example.com/${id}`));
  expect(stars[0]).toEqual({ id: "1000", url: "https://example.com/1000", title: "Post 1000", publishedAt: new Date(1700000000 * 1000).toISOString(), feedUrl: "https://daringfireball.net/feeds/main", content: "<p>1000</p>", author: "A" });
  const contents = s.calls.filter(c => c.path.startsWith("/reader/api/0/stream/items/contents")).map(c => new URLSearchParams(c.body).getAll("i").length);
  expect(contents).toEqual([4, 2]);
  expect(s.calls.filter(c => c.path.includes("items/ids")).every(c => c.path.includes("s=user%2F-%2Fstate%2Fcom.google%2Fstarred"))).toBe(true);
});

test("a star whose origin gives no feed address is matched through the subscription it came from", async () => {
  const src = greaderSource({ service: GREADER_SERVICES.freshrss, base: BASE, username: "me", password: "api-pw", fetchImpl: server().impl });
  await src.subscriptions();
  const stars = await src.starred(10);
  expect(stars.find(x => x.url.endsWith("/1006"))!.feedUrl).toBe("https://daringfireball.net/feeds/main");
});

test("wrong credentials, said for each service in its own terms", async () => {
  const refuse = server({ login: () => new Response("Unauthorized!", { status: 401 }) }).impl;
  const fresh = await greaderSource({ service: GREADER_SERVICES.freshrss, base: BASE, username: "me", password: "x", fetchImpl: refuse }).check().catch(e => e);
  expect(fresh).toBeInstanceOf(ImportAuthError);
  expect(fresh.message).toBe("FreshRSS did not accept that username and API password. The API password is the one under Profile, not your login password.");
  const bq = server({ login: () => new Response("Error=BadAuthentication", { status: 403, headers: { "X-BQ-LoginErrorReason": "YearSubscriptionExpired" } }) }).impl;
  const bqErr = await greaderSource({ service: GREADER_SERVICES.bazqux, username: "me", password: "x", fetchImpl: bq }).check().catch(e => e);
  expect(bqErr.message).toBe("BazQux says your subscription has expired, so it will not let other apps in.");
  const off = server({ login: () => new Response("", { status: 503 }) }).impl;
  const offErr = await greaderSource({ service: GREADER_SERVICES.freshrss, base: BASE, username: "me", password: "x", fetchImpl: off }).check().catch(e => e);
  expect(offErr).toBeInstanceOf(ImportServiceError);
  expect(offErr.message).toBe("FreshRSS's API is switched off. Whoever runs your FreshRSS turns it on under Authentication → Allow API access.");
});

test("the fixed services know their own addresses; FreshRSS needs one", () => {
  expect(GREADER_SERVICES.theoldreader.base).toBe("https://theoldreader.com");
  expect(GREADER_SERVICES.bazqux.base).toBe("https://bazqux.com");
  expect(() => greaderSource({ service: GREADER_SERVICES.freshrss, username: "u", password: "p" })).toThrow(/address/);
});
