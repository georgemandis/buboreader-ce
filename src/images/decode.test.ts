import { test, expect, describe } from "bun:test";
import { PNG } from "pngjs";
import jpeg from "jpeg-js";
import { decodeImage, downscale, fitToCells, renderHalfBlocks, type RgbaImage } from "./decode";

function solid(w: number, h: number, fill: (x: number, y: number) => [number, number, number]): RgbaImage {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = fill(x, y); const i = (y * w + x) * 4; data[i] = r; data[i + 1] = g; data[i + 2] = b; data[i + 3] = 255; }
  return { width: w, height: h, data };
}
function toPng(img: RgbaImage): Uint8Array { const p = new PNG({ width: img.width, height: img.height }); p.data = Buffer.from(img.data); return new Uint8Array(PNG.sync.write(p)); }

describe("decodeImage", () => {
  test("decodes PNG and JPEG to RGBA", () => {
    const src = solid(8, 4, (x) => (x < 4 ? [255, 0, 0] : [0, 0, 255]));
    const png = decodeImage(toPng(src), "image/png");
    expect(png).toMatchObject({ width: 8, height: 4 });
    expect([...png!.data.slice(0, 3)]).toEqual([255, 0, 0]);
    const jpg = decodeImage(new Uint8Array(jpeg.encode({ data: Buffer.from(src.data), width: 8, height: 4 }, 100).data), "image/jpeg");
    expect(jpg).toMatchObject({ width: 8, height: 4 });
    expect(jpg!.data[0]).toBeGreaterThan(200);
  });
  test("sniffs the format from magic bytes when the media type is missing or wrong", () => {
    const png = toPng(solid(2, 2, () => [1, 2, 3]));
    expect(decodeImage(png, "application/octet-stream")?.width).toBe(2);
  });
  test("returns null for unsupported formats", () => {
    expect(decodeImage(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]), "image/webp")).toBeNull();
  });
});

describe("downscale", () => {
  test("box-filters to the requested size", () => {
    const src = solid(4, 4, (x, y) => (x < 2 ? (y < 2 ? [255, 0, 0] : [0, 255, 0]) : (y < 2 ? [0, 0, 255] : [255, 255, 255])));
    const out = downscale(src, 2, 2);
    expect(out.width).toBe(2);
    expect([...out.data.slice(0, 3)]).toEqual([255, 0, 0]);
    expect([...out.data.slice(4, 7)]).toEqual([0, 0, 255]);
    expect([...out.data.slice(12, 15)]).toEqual([255, 255, 255]);
  });
});

describe("fitToCells", () => {
  test("preserves aspect ratio within the cell budget (a cell is two half-block pixels tall)", () => {
    // 200x100 image into 40 cols x 20 rows → width-bound: 40 cols = 40px, 20px tall = 10 rows
    expect(fitToCells(200, 100, 40, 20)).toEqual({ cols: 40, rows: 10 });
    // tall image, height-bound: 100x400 into 40x20 → 40 px rows*2 = 40px tall → width 10
    expect(fitToCells(100, 400, 40, 20)).toEqual({ cols: 10, rows: 20 });
  });
});

describe("renderHalfBlocks", () => {
  test("emits one line per two pixel rows with 24-bit fg (top) and bg (bottom)", () => {
    const img = solid(2, 2, (_x, y) => (y === 0 ? [255, 0, 0] : [0, 0, 255]));
    const lines = renderHalfBlocks(img);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain("\x1b[38;2;255;0;0m\x1b[48;2;0;0;255m▀");
    expect(lines[0].endsWith("\x1b[0m")).toBe(true);
    expect((lines[0].match(/▀/g) ?? []).length).toBe(2);
  });
  test("odd heights render the last row with top colour only", () => {
    const lines = renderHalfBlocks(solid(1, 3, () => [9, 9, 9]));
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain("\x1b[38;2;9;9;9m\x1b[49m▀");
  });
});

describe("fitToCells with a native-size cap (graphics protocols)", () => {
  test("does not blow a small image up past roughly its native size", () => {
    // 64x32 px image, cells assumed 8x16 px → at most 8 cols x 2 rows
    expect(fitToCells(64, 32, 88, 22, { cellPx: [8, 16] })).toEqual({ cols: 8, rows: 2 });
    // large image still fills the budget
    expect(fitToCells(2000, 1000, 88, 22, { cellPx: [8, 16] })).toEqual({ cols: 88, rows: 22 });
  });
});
