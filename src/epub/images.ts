import { SERVICE } from "../edition/identity";
import { guardedFetch } from "../net/guarded-fetch";
export interface EpubImage {
  data: Uint8Array;
  mediaType: string;
  filename: string;
}

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 10_000;

const EXTENSIONS: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

export async function fetchImages(urls: string[]): Promise<Map<string, EpubImage>> {
  const unique = [...new Set(urls)];
  const fetched = new Map<string, { data: Uint8Array; mediaType: string }>();

  await Promise.all(unique.map(async (url) => {
    try {
      const res = await guardedFetch(url, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        headers: { "User-Agent": SERVICE.fetchAgent },
      });
      if (!res.ok) return;
      const mediaType = (res.headers.get("content-type") ?? "").split(";")[0].trim();
      if (!EXTENSIONS[mediaType]) return;
      const data = new Uint8Array(await res.arrayBuffer());
      if (data.byteLength === 0 || data.byteLength > MAX_IMAGE_BYTES) return;
      fetched.set(url, { data, mediaType });
    } catch {
      // a missing image never fails the build
    }
  }));

  // Assign filenames in first-seen URL order so output is deterministic
  const result = new Map<string, EpubImage>();
  let n = 0;
  for (const url of unique) {
    const f = fetched.get(url);
    if (!f) continue;
    n += 1;
    result.set(url, { ...f, filename: `img-${n}.${EXTENSIONS[f.mediaType]}` });
  }
  return result;
}
