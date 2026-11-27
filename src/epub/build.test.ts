import { describe, it, expect, afterAll } from "bun:test";
import { unzipSync, strFromU8 } from "fflate";
import { buildEpub } from "./build";
import type { PostWithState } from "../types";

const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const server = Bun.serve({
  port: 0,
  fetch: () => new Response(PNG_BYTES, { headers: { "content-type": "image/png" } }),
});
afterAll(() => server.stop());

function post(overrides: Partial<PostWithState>): PostWithState {
  return {
    id: 1, feedId: 1, guid: "g", title: "A Post", link: "https://f.com/p",
    content: "<p>Hello</p>", summary: "", pubDate: "2026-07-03T10:00:00",
    author: "", imageUrl: null, read: 0, starred: 0,
    feedTitle: "Feed", category: "uncategorized",
    ...overrides,
  } as PostWithState;
}

describe("buildEpub", () => {
  it("produces a valid epub container", async () => {
    const out = await buildEpub([post({}), post({ id: 2, guid: "g2", title: "Second", feedTitle: "Another Feed" })], { title: "Bubo Digest — 2026-07-03" });

    // mimetype must be the FIRST zip entry and stored uncompressed:
    // the local file header puts the name at byte 30.
    expect(strFromU8(out.slice(30, 38))).toBe("mimetype");

    const files = unzipSync(out);
    expect(strFromU8(files["mimetype"])).toBe("application/epub+zip");
    expect(files["META-INF/container.xml"]).toBeDefined();
    const opf = strFromU8(files["OEBPS/content.opf"]);
    expect(opf).toContain("Bubo Digest — 2026-07-03");
    expect(files["OEBPS/chapter-1.xhtml"]).toBeDefined();
    expect(files["OEBPS/chapter-2.xhtml"]).toBeDefined();
    expect(files["OEBPS/nav.xhtml"]).toBeDefined();
    expect(files["OEBPS/toc.ncx"]).toBeDefined();

    // chapters sorted by feed title: "Another Feed" before "Feed"
    expect(strFromU8(files["OEBPS/chapter-1.xhtml"])).toContain("Second");
  });

  it("embeds images and rewrites srcs", async () => {
    const url = `http://localhost:${server.port}/pic.png`;
    const out = await buildEpub([post({ content: `<p>look</p><img src="${url}" alt="x"/>` })], { title: "T" });
    const files = unzipSync(out);
    expect(files["OEBPS/images/img-1.png"]).toEqual(PNG_BYTES);
    expect(strFromU8(files["OEBPS/chapter-1.xhtml"])).toContain(`src="images/img-1.png"`);
    expect(strFromU8(files["OEBPS/content.opf"])).toContain(`href="images/img-1.png" media-type="image/png"`);
  });
});
