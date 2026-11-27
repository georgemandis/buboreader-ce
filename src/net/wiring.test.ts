import { test, expect, afterAll, beforeAll } from "bun:test";
import { fetchFeed, discoverFeeds } from "../feeds/fetcher";
import { fetchOpml } from "../feeds/import";
import { fetchImage } from "../images/fetch";
import { fetchImages } from "../epub/images";

// Every way the server fetches a reader's address goes through the guard: with
// private addresses not allowed (as on the hosted service), a local server is
// out of reach for all of them.
const server = Bun.serve({ port: 0, fetch: () => new Response("<rss><channel><title>t</title></channel></rss>", { headers: { "Content-Type": "application/rss+xml" } }) });
const local = `http://127.0.0.1:${server.port}`;
let saved: string | undefined;
beforeAll(() => { saved = process.env.BUBO_ALLOW_PRIVATE_ADDRESSES; delete process.env.BUBO_ALLOW_PRIVATE_ADDRESSES; });
afterAll(() => { if (saved !== undefined) process.env.BUBO_ALLOW_PRIVATE_ADDRESSES = saved; server.stop(true); });

test("a feed on a private address is refused, with a line fit to show the reader", async () => {
  const r = await fetchFeed(`${local}/feed`);
  expect(r.feed).toBeNull();
  expect(r.error).toBe("That address is not on the public internet, so Bubo will not fetch it.");
});
test("so are discovery, OPML and images", async () => {
  await expect(discoverFeeds(`${local}/`)).rejects.toThrow(/not on the public internet/);
  await expect(fetchOpml(`${local}/subs.opml`)).rejects.toThrow(/^That address is not on the public internet/);
  expect(await fetchImage(`${local}/a.png`)).toBeNull();
  expect((await fetchImages([`${local}/a.png`])).size).toBe(0);
});
