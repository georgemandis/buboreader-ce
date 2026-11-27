import { runtime } from "../runtime";

// Image decoding is pure JS and synchronous: a large photo stops the process
// for a second and can take a hundred megabytes while it does. Alone in a
// process that is one reader's wait. In a session host it is everyone's, so
// there the viewer declines the biggest images, reads sizes from headers, and
// decodes one image at a time.

export const HOST_MAX_BYTES = 3 << 20;
export const HOST_MAX_PIXELS = 12_000_000;
export const TOO_LARGE_MESSAGE = "too large to show here; y copies the link";

/** Width and height from the file's header (PNG, GIF, JPEG, WebP), without decoding it; null when not recognised. */
export function readDimensions(b: Uint8Array): { width: number; height: number } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length >= 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { width: v.getUint32(16), height: v.getUint32(20) };
  if (b.length >= 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
  if (b.length >= 30 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
    const kind = String.fromCharCode(b[12]!, b[13]!, b[14]!, b[15]!);
    if (kind === "VP8X") return { width: 1 + (b[24]! | (b[25]! << 8) | (b[26]! << 16)), height: 1 + (b[27]! | (b[28]! << 8) | (b[29]! << 16)) };
    if (kind === "VP8 ") return { width: v.getUint16(26, true) & 0x3fff, height: v.getUint16(28, true) & 0x3fff };
    if (kind === "VP8L") { const n = v.getUint32(21, true); return { width: 1 + (n & 0x3fff), height: 1 + ((n >> 14) & 0x3fff) }; }
    return null;
  }
  if (b.length >= 4 && b[0] === 0xff && b[1] === 0xd8) {
    // Walk the segments to the first start-of-frame marker.
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const marker = b[i + 1]!;
      if (marker === 0xff) { i++; continue; }
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
      if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { i += 2; continue; }
      i += 2 + v.getUint16(i + 2);
    }
  }
  return null;
}

/** In a session host: too many bytes, or too many pixels by its header. Never true elsewhere. */
export function tooLargeForHost(bytes: Uint8Array): boolean {
  if (!runtime.hostMode) return false;
  if (bytes.length > HOST_MAX_BYTES) return true;
  const d = readDimensions(bytes);
  return d !== null && d.width * d.height > HOST_MAX_PIXELS;
}

/** One decode at a time, in the order asked. A failed job does not hold up the next. */
export const decodeQueue = (() => {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run<T>(fn: () => T | Promise<T>): Promise<T> {
      // A macrotask between jobs: the decode is synchronous, and without this two queued decodes run back to back while every other reader waits.
      const turn = () => new Promise<void>(resolve => setTimeout(resolve, 0));
      const job = () => turn().then(fn);
      const next = tail.then(job, job);
      tail = next.catch(() => {});
      return next;
    },
  };
})();
