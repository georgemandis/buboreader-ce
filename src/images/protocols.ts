import { deflateSync } from "zlib";
import type { RgbaImage } from "./decode";

const CHUNK = 4096;

function kittyChunks(control: string, base64: string): string {
  let out = "";
  for (let i = 0; i < base64.length; i += CHUNK) {
    const last = i + CHUNK >= base64.length;
    const head = i === 0 ? `${control},m=${last ? 0 : 1}` : `m=${last ? 0 : 1}`;
    out += `\x1b_G${head};${base64.slice(i, i + CHUNK)}\x1b\\`;
  }
  return out;
}

// Kitty graphics protocol, PNG passthrough (the terminal decodes). q=2: no replies.
export function kittyPngSequence(png: Uint8Array, cols: number, rows: number): string {
  return kittyChunks(`a=T,f=100,c=${cols},r=${rows},q=2`, Buffer.from(png).toString("base64"));
}

// Kitty graphics protocol, raw RGB (for formats the terminal may not decode).
export function kittyRgbSequence(img: RgbaImage, cols: number, rows: number): string {
  const rgb = new Uint8Array(img.width * img.height * 3);
  for (let i = 0, o = 0; i < img.data.length; i += 4, o += 3) { rgb[o] = img.data[i]; rgb[o + 1] = img.data[i + 1]; rgb[o + 2] = img.data[i + 2]; }
  const z = deflateSync(rgb);
  return kittyChunks(`a=T,f=24,s=${img.width},v=${img.height},o=z,c=${cols},r=${rows},q=2`, Buffer.from(z).toString("base64"));
}

export function kittyDeleteAll(): string {
  return "\x1b_Ga=d,d=A,q=2\x1b\\";
}

// iTerm2 inline images: any file format the terminal understands.
export function iterm2Sequence(bytes: Uint8Array, cols: number, rows: number): string {
  return `\x1b]1337;File=inline=1;size=${bytes.length};width=${cols};height=${rows};preserveAspectRatio=1:${Buffer.from(bytes).toString("base64")}\x07`;
}
