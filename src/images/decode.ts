import { PNG } from "pngjs";
import jpeg from "jpeg-js";

export interface RgbaImage { width: number; height: number; data: Uint8Array; }

function sniff(bytes: Uint8Array): "png" | "jpeg" | null {
  if (bytes.length > 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "png";
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "jpeg";
  return null;
}

// Pure-JS decode (no native deps: sharp cannot load inside a Bun-compiled
// binary). PNG and JPEG only; callers fall back to a message for the rest.
export function decodeImage(bytes: Uint8Array, mediaType: string): RgbaImage | null {
  const kind = sniff(bytes) ?? (mediaType === "image/png" ? "png" : mediaType === "image/jpeg" ? "jpeg" : null);
  try {
    if (kind === "png") {
      const png = PNG.sync.read(Buffer.from(bytes));
      return { width: png.width, height: png.height, data: new Uint8Array(png.data.buffer, png.data.byteOffset, png.data.length) };
    }
    if (kind === "jpeg") {
      const j = jpeg.decode(bytes, { useTArray: true, maxMemoryUsageInMB: 256 });
      return { width: j.width, height: j.height, data: new Uint8Array(j.data.buffer, j.data.byteOffset, j.data.length) };
    }
  } catch {
    return null;
  }
  return null;
}

// Box-filter downscale (also handles upscale by nearest sampling of boxes).
export function downscale(img: RgbaImage, width: number, height: number): RgbaImage {
  width = Math.max(1, width); height = Math.max(1, height);
  if (width >= img.width && height >= img.height) return img;
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const y0 = Math.floor(y * img.height / height), y1 = Math.max(y0 + 1, Math.floor((y + 1) * img.height / height));
    for (let x = 0; x < width; x++) {
      const x0 = Math.floor(x * img.width / width), x1 = Math.max(x0 + 1, Math.floor((x + 1) * img.width / width));
      let r = 0, g = 0, b = 0, a = 0, n = 0;
      for (let yy = y0; yy < y1; yy++) for (let xx = x0; xx < x1; xx++) {
        const i = (yy * img.width + xx) * 4; r += img.data[i]; g += img.data[i + 1]; b += img.data[i + 2]; a += img.data[i + 3]; n++;
      }
      const o = (y * width + x) * 4;
      out[o] = r / n; out[o + 1] = g / n; out[o + 2] = b / n; out[o + 3] = a / n;
    }
  }
  return { width, height, data: out };
}

// Fit an image into a cell budget. A terminal cell is roughly twice as tall as
// wide, and half-blocks give two pixels per cell vertically, so one cell ≈ one
// square pixel wide by two square pixels tall.
//
// With `cellPx` (graphics protocols, where the terminal scales pixels into
// cells) the result is also capped near the image's native size, assuming a
// cell of that many pixels, so small images are not blown up to fill the pane.
export function fitToCells(imgW: number, imgH: number, maxCols: number, maxRows: number, opts: { cellPx?: [number, number] } = {}): { cols: number; rows: number } {
  if (opts.cellPx) {
    const [cw, ch] = opts.cellPx;
    maxCols = Math.min(maxCols, Math.max(1, Math.ceil(imgW / cw)));
    maxRows = Math.min(maxRows, Math.max(1, Math.ceil(imgH / ch)));
    const scale = Math.min(maxCols / (imgW / cw), maxRows / (imgH / ch));
    return { cols: Math.max(1, Math.floor((imgW / cw) * scale)), rows: Math.max(1, Math.ceil((imgH / ch) * scale)) };
  }
  const scale = Math.min(maxCols / imgW, (maxRows * 2) / imgH);
  const cols = Math.max(1, Math.floor(imgW * scale));
  const rows = Math.max(1, Math.ceil((imgH * scale) / 2));
  return { cols, rows: Math.min(rows, maxRows) };
}

// Render as Unicode upper-half-blocks: fg = top pixel, bg = bottom pixel.
export function renderHalfBlocks(img: RgbaImage): string[] {
  const lines: string[] = [];
  for (let y = 0; y < img.height; y += 2) {
    let line = "";
    for (let x = 0; x < img.width; x++) {
      const t = (y * img.width + x) * 4;
      line += `\x1b[38;2;${img.data[t]};${img.data[t + 1]};${img.data[t + 2]}m`;
      if (y + 1 < img.height) {
        const b = ((y + 1) * img.width + x) * 4;
        line += `\x1b[48;2;${img.data[b]};${img.data[b + 1]};${img.data[b + 2]}m`;
      } else {
        line += "\x1b[49m";
      }
      line += "▀";
    }
    lines.push(line + "\x1b[0m");
  }
  return lines;
}
