import { apiFetch, apiJson } from "./http";
import { ImportAuthError } from "./errors";
import type { ImportedFeed, ImportedStar, ReaderSource } from "./reader";

// Feedbin's API v2 (github.com/feedbin/feedbin-api): HTTP Basic with the
// reader's email and password, read-only.

const BASE = "https://api.feedbin.com/v2";
const BATCH = 100;   // entries.json takes at most 100 ids

interface Subscription { feed_id: number; title: string | null; feed_url: string; site_url: string | null }
interface Tagging { feed_id: number; name: string }
interface Entry { id: number; feed_id: number; title: string | null; url: string | null; author: string | null; content: string | null; published: string | null }

export function feedbinSource(opts: { email: string; password: string; fetchImpl?: typeof fetch }): ReaderSource & { check(): Promise<void> } {
  const auth = { Authorization: `Basic ${Buffer.from(`${opts.email}:${opts.password}`).toString("base64")}` };
  const get = (path: string) => apiFetch("Feedbin", `${BASE}${path}`, { headers: auth }, opts.fetchImpl);
  const feedUrls = new Map<number, string>();

  return {
    name: "Feedbin",
    async check() {
      const res = await get("/authentication.json");
      if (res.status === 401) throw new ImportAuthError("Feedbin did not accept that email and password.");
      await apiJson("Feedbin", res).catch(() => {});
    },
    async subscriptions(): Promise<ImportedFeed[]> {
      const [subs, tags] = await Promise.all([
        get("/subscriptions.json").then(r => apiJson<Subscription[]>("Feedbin", r)),
        get("/taggings.json").then(r => apiJson<Tagging[]>("Feedbin", r)).catch(() => [] as Tagging[]),
      ]);
      const firstTag = new Map<number, string>();
      for (const t of tags) if (!firstTag.has(t.feed_id)) firstTag.set(t.feed_id, t.name);
      for (const s of subs) feedUrls.set(s.feed_id, s.feed_url);
      return subs.map(s => ({ url: s.feed_url, title: s.title ?? s.feed_url, siteUrl: s.site_url, category: firstTag.get(s.feed_id) ?? null }));
    },
    async starred(limit, onProgress): Promise<ImportedStar[]> {
      if (feedUrls.size === 0) for (const s of await get("/subscriptions.json").then(r => apiJson<Subscription[]>("Feedbin", r))) feedUrls.set(s.feed_id, s.feed_url);
      // Entry ids grow over time, so the largest are the newest stars' posts.
      const ids = (await get("/starred_entries.json").then(r => apiJson<number[]>("Feedbin", r))).sort((a, b) => b - a).slice(0, limit);
      const out: ImportedStar[] = [];
      for (let i = 0; i < ids.length; i += BATCH) {
        const batch = ids.slice(i, i + BATCH);
        const entries = await get(`/entries.json?ids=${batch.join(",")}`).then(r => apiJson<Entry[]>("Feedbin", r));
        const byId = new Map(entries.map(e => [e.id, e]));
        for (const id of batch) {
          const e = byId.get(id);
          if (!e || !e.url) continue;
          out.push({ id: String(e.id), url: e.url, title: e.title ?? "", publishedAt: e.published ? new Date(e.published).toISOString() : null, feedUrl: feedUrls.get(e.feed_id) ?? null, content: e.content ?? "", author: e.author ?? null });
        }
        onProgress?.(out.length);
      }
      return out;
    },
  };
}
