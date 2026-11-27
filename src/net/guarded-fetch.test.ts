import { test, expect, describe, afterAll } from "bun:test";
import { addressIsPrivate, guardedFetch, NotPublicError } from "./guarded-fetch";

// The server fetches addresses readers give it (feeds, OPML, images in posts).
// Only public addresses: never the server itself, its private network, or the
// hosting provider's internal one.

describe("which addresses are private", () => {
  test.each([
    "127.0.0.1", "127.8.9.10", "10.0.0.1", "172.16.0.1", "172.31.255.255", "192.168.1.1", "169.254.169.254", "0.0.0.0", "100.64.0.1", "100.127.255.255", "224.0.0.1", "255.255.255.255",
    "::1", "::", "fe80::1", "fc00::1", "fd12:3456::1", "fdaa:0:1::2", "ff02::1", "::ffff:127.0.0.1", "::ffff:10.1.2.3", "::ffff:7f00:1", "64:ff9b::a00:1",
  ])("%s is private", ip => expect(addressIsPrivate(ip)).toBe(true));
  test.each(["93.184.216.34", "1.1.1.1", "172.32.0.1", "100.128.0.1", "2606:4700:4700::1111", "::ffff:93.184.216.34"])("%s is public", ip => expect(addressIsPrivate(ip)).toBe(false));
});

const server = Bun.serve({ port: 0, fetch: () => new Response("<rss/>", { headers: { "Content-Type": "application/rss+xml" } }) });
afterAll(() => server.stop(true));
const local = `http://127.0.0.1:${server.port}/feed`;

describe("guardedFetch", () => {
  test("refuses an address on the server's own network, before connecting", async () => {
    await expect(guardedFetch(local, {}, { allowPrivate: false })).rejects.toBeInstanceOf(NotPublicError);
    await expect(guardedFetch(`http://localhost:${server.port}/feed`, {}, { allowPrivate: false })).rejects.toBeInstanceOf(NotPublicError);
  });
  test("a name that resolves to a private address is refused too", async () => {
    const resolve = async () => ["10.0.0.7"];
    let fetched = 0;
    const fetchImpl = (async () => { fetched++; return new Response("x"); }) as unknown as typeof fetch;
    await expect(guardedFetch("https://feeds.example.com/rss", {}, { allowPrivate: false, resolve, fetchImpl })).rejects.toBeInstanceOf(NotPublicError);
    expect(fetched).toBe(0);
  });
  test("every redirect is checked: a public address cannot send the server somewhere private", async () => {
    const resolve = async (host: string) => (host === "public.example" ? ["93.184.216.34"] : ["10.0.0.9"]);
    const seen: string[] = [];
    const fetchImpl = (async (url: string) => { seen.push(String(url)); return new Response(null, { status: 302, headers: { Location: "http://inside.example/secret" } }); }) as unknown as typeof fetch;
    await expect(guardedFetch("https://public.example/rss", {}, { allowPrivate: false, resolve, fetchImpl })).rejects.toBeInstanceOf(NotPublicError);
    expect(seen).toEqual(["https://public.example/rss"]);
  });
  test("redirects between public addresses are followed, and the response says where it ended", async () => {
    const resolve = async () => ["93.184.216.34"];
    const fetchImpl = (async (url: string) => (String(url).endsWith("/old") ? new Response(null, { status: 301, headers: { Location: "/new" } }) : new Response("ok"))) as unknown as typeof fetch;
    const res = await guardedFetch("https://public.example/old", {}, { allowPrivate: false, resolve, fetchImpl });
    expect(await res.text()).toBe("ok");
    expect(res.url).toBe("https://public.example/new");
  });
  test("too many redirects is an error, not a loop", async () => {
    const resolve = async () => ["93.184.216.34"];
    const fetchImpl = (async () => new Response(null, { status: 302, headers: { Location: "/again" } })) as unknown as typeof fetch;
    await expect(guardedFetch("https://public.example/a", {}, { allowPrivate: false, resolve, fetchImpl })).rejects.toThrow(/redirect/i);
  });
  test("only http and https", async () => {
    for (const u of ["file:///etc/passwd", "ftp://example.com/x", "gopher://example.com/"]) await expect(guardedFetch(u, {}, { allowPrivate: false })).rejects.toBeInstanceOf(NotPublicError);
  });
  test("a server that allows private addresses (a home server) fetches them", async () => {
    const res = await guardedFetch(local, {}, { allowPrivate: true });
    expect(await res.text()).toBe("<rss/>");
  });
});

test("192.0.x.x is public apart from its two small reserved blocks (WordPress.com serves blogs from 192.0.64.0/18)", () => {
  expect(addressIsPrivate("192.0.66.2")).toBe(false);     // 9to5mac.com, 2026-11-27
  expect(addressIsPrivate("192.0.78.24")).toBe(false);
  expect(addressIsPrivate("::ffff:192.0.66.2")).toBe(false);
  expect(addressIsPrivate("192.0.0.1")).toBe(true);       // IETF protocol assignments, 192.0.0.0/24
  expect(addressIsPrivate("192.0.2.1")).toBe(true);       // documentation, 192.0.2.0/24
  expect(addressIsPrivate("198.51.100.7")).toBe(true);    // documentation
  expect(addressIsPrivate("203.0.113.7")).toBe(true);     // documentation
});
