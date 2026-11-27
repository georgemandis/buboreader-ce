import { describe, it, expect, afterAll } from "bun:test";
import { fetchImages } from "./images";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const server = Bun.serve({
  port: 0,
  fetch(req) {
    const path = new URL(req.url).pathname;
    if (path === "/ok.png") return new Response(PNG_BYTES, { headers: { "content-type": "image/png" } });
    if (path === "/big.jpg") return new Response(new Uint8Array(3 * 1024 * 1024), { headers: { "content-type": "image/jpeg" } });
    if (path === "/weird.bin") return new Response("x", { headers: { "content-type": "application/octet-stream" } });
    return new Response("nope", { status: 404 });
  },
});
afterAll(() => server.stop());
const base = `http://localhost:${server.port}`;

describe("fetchImages", () => {
  it("fetches, dedupes, and names images deterministically", async () => {
    const result = await fetchImages([`${base}/ok.png`, `${base}/ok.png`]);
    expect(result.size).toBe(1);
    const img = result.get(`${base}/ok.png`)!;
    expect(img.filename).toBe("img-1.png");
    expect(img.mediaType).toBe("image/png");
    expect(img.data).toEqual(PNG_BYTES);
  });

  it("skips 404s, oversized bodies, and unknown types without throwing", async () => {
    const result = await fetchImages([
      `${base}/missing.png`,
      `${base}/big.jpg`,
      `${base}/weird.bin`,
      `${base}/ok.png`,
    ]);
    expect(result.size).toBe(1);
    expect(result.get(`${base}/ok.png`)!.filename).toBe("img-1.png"); // numbering counts successes only
  });
});
