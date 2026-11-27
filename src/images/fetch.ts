import { SERVICE } from "../edition/identity";
import { guardedFetch } from "../net/guarded-fetch";
const MAX_BYTES = 8 * 1024 * 1024;
const TIMEOUT_MS = 10_000;

export interface FetchedImage { bytes: Uint8Array; mediaType: string; }

export async function fetchImage(url: string): Promise<FetchedImage | null> {
  try {
    const res = await guardedFetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { "User-Agent": SERVICE.fetchAgent, Accept: "image/*" },
    });
    if (!res.ok) return null;
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > MAX_BYTES) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > MAX_BYTES) return null;
    return { bytes: buf, mediaType: (res.headers.get("content-type") ?? "").split(";")[0].trim() };
  } catch {
    return null;
  }
}
