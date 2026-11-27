import { apiFetch, apiJson } from "./http";
import { ImportAuthError, ImportServiceError } from "./errors";
import type { ImportedFeed, ImportedStar, ReaderSource } from "./reader";

// Miniflux's own REST API (miniflux.app/docs/api.html), read-only: an API key
// (Settings → API Keys), or the username and password. The address is the
// Miniflux root, with its base path if it has one.

const PAGE = 500;   // the server allows up to 1,000 per request

interface Feed { id: number; title: string; feed_url: string; site_url: string; category?: { title?: string } }
interface Entry { id: number; url: string; title: string; published_at: string | null; content: string; author: string; feed?: { feed_url?: string } }

export function minifluxSource(opts: { base: string; apiKey?: string; username?: string; password?: string; fetchImpl?: typeof fetch; page?: number }): ReaderSource & { check(): Promise<void> } {
  const base = opts.base.trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) throw new ImportServiceError("Miniflux needs your server's address, starting with https://.");
  const auth: Record<string, string> = opts.apiKey
    ? { "X-Auth-Token": opts.apiKey }
    : { Authorization: `Basic ${Buffer.from(`${opts.username ?? ""}:${opts.password ?? ""}`).toString("base64")}` };
  const page = opts.page ?? PAGE;
  const get = async <T>(path: string): Promise<T> => {
    const res = await apiFetch("Miniflux", `${base}/v1${path}`, { headers: auth }, opts.fetchImpl);
    if (res.status === 401) throw new ImportAuthError("Miniflux did not accept that API key or password. Make an API key under Settings → API Keys.");
    return apiJson<T>("Miniflux", res);
  };
  return {
    name: "Miniflux",
    async check() { await get("/me"); },
    async subscriptions(): Promise<ImportedFeed[]> {
      const feeds = await get<Feed[]>("/feeds");
      // "All" is the category Miniflux puts every feed in until you choose one.
      return feeds.map(f => ({ url: f.feed_url, title: f.title || f.feed_url, siteUrl: f.site_url || null, category: f.category?.title && f.category.title !== "All" ? f.category.title : null }));
    },
    async starred(limit, onProgress): Promise<ImportedStar[]> {
      const out: ImportedStar[] = [];
      for (let offset = 0; out.length < limit; offset += page) {
        const n = Math.min(page, limit - out.length);
        const { entries = [], total = 0 } = await get<{ entries?: Entry[]; total?: number }>(`/entries?starred=true&limit=${n}&offset=${offset}&order=published_at&direction=desc`);
        for (const e of entries) out.push({ id: String(e.id), url: e.url, title: e.title ?? "", publishedAt: e.published_at ? new Date(e.published_at).toISOString() : null, feedUrl: e.feed?.feed_url ?? null, content: e.content ?? "", author: e.author || null });
        onProgress?.(out.length);
        if (entries.length < n || offset + n >= total) break;
      }
      return out.slice(0, limit);
    },
  };
}
