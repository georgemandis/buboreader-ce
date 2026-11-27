import { test, expect } from "bun:test";
import { fetchImage } from "./fetch";

test("fetchImage returns bytes and media type, and rejects oversized bodies", async () => {
  const server = Bun.serve({ port: 0, fetch(req) {
    const url = new URL(req.url);
    if (url.pathname === "/ok.png") return new Response(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), { headers: { "content-type": "image/png" } });
    if (url.pathname === "/big") return new Response(new Uint8Array(9 * 1024 * 1024), { headers: { "content-type": "image/png" } });
    return new Response("nope", { status: 404 });
  } });
  try {
    const base = `http://127.0.0.1:${server.port}`;
    const ok = await fetchImage(`${base}/ok.png`);
    expect(ok).toMatchObject({ mediaType: "image/png" });
    expect(ok!.bytes.length).toBe(4);
    expect(await fetchImage(`${base}/big`)).toBeNull();
    expect(await fetchImage(`${base}/missing`)).toBeNull();
  } finally { server.stop(true); }
});
