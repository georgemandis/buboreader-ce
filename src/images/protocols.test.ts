import { test, expect, describe } from "bun:test";
import { inflateSync } from "zlib";
import { kittyPngSequence, kittyRgbSequence, kittyDeleteAll, iterm2Sequence } from "./protocols";

describe("kitty", () => {
  test("PNG passthrough is chunked at 4096 base64 bytes with the placement on the first chunk", () => {
    const bytes = new Uint8Array(10000).map((_, i) => i & 0xff);
    const seq = kittyPngSequence(bytes, 40, 12);
    const chunks = seq.split("\x1b\\").filter(Boolean);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks[0]).toMatch(/^\x1b_Ga=T,f=100,c=40,r=12,q=2,m=1;/);
    expect(chunks[chunks.length - 1]).toMatch(/^\x1b_Gm=0;/);
    const payload = chunks.map(c => c.slice(c.indexOf(";") + 1)).join("");
    expect(new Uint8Array(Buffer.from(payload, "base64"))).toEqual(bytes);
    for (const c of chunks) expect(c.slice(c.indexOf(";") + 1).length).toBeLessThanOrEqual(4096);
  });
  test("raw RGB is zlib-compressed with dimensions in the control data", () => {
    const rgba = new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255]);
    const seq = kittyRgbSequence({ width: 2, height: 1, data: rgba }, 2, 1);
    const first = seq.split("\x1b\\")[0];
    expect(first).toMatch(/^\x1b_Ga=T,f=24,s=2,v=1,o=z,c=2,r=1,q=2,m=[01];/);
    const payload = seq.split("\x1b\\").filter(Boolean).map(c => c.slice(c.indexOf(";") + 1)).join("");
    expect(new Uint8Array(inflateSync(Buffer.from(payload, "base64")))).toEqual(new Uint8Array([255, 0, 0, 0, 255, 0]));
  });
  test("delete-all clears visible placements", () => {
    expect(kittyDeleteAll()).toBe("\x1b_Ga=d,d=A,q=2\x1b\\");
  });
});

describe("iterm2", () => {
  test("inline file with cell dimensions and preserved aspect ratio", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const seq = iterm2Sequence(bytes, 30, 10);
    expect(seq).toBe(`\x1b]1337;File=inline=1;size=3;width=30;height=10;preserveAspectRatio=1:${Buffer.from(bytes).toString("base64")}\x07`);
  });
});
