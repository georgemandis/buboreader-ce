import { apiFetch, apiJson } from "./http";
import { ImportAuthError, ImportServiceError } from "./errors";
import type { ImportedFeed, ImportedStar, ReaderSource } from "./reader";

// The Google Reader API, as FreshRSS, The Old Reader and BazQux speak it.
// ClientLogin gives a token; reads carry `Authorization: GoogleLogin auth=…`.
// No T token: that is for writing, and an import only reads. Every request
// asks for JSON (FreshRSS answers 501 without it, The Old Reader has no XML).
// Stars come as ids (stream/items/ids) then posts (stream/items/contents),
// the one way all of them support. A feed's address is read from its `url`
// field, never taken apart from an id: ids differ on every service.

export interface GReaderService {
  name: string;
  /** Fixed address, or undefined when the reader gives their own server's. */
  base?: string;
  /** Why a login was refused, in this service's terms. */
  refused: string;
  /** Optional finer reasons, from a response header. */
  reasonHeader?: string;
  reasons?: Record<string, string>;
  /** What a 503 at login means. */
  unavailable?: string;
}

export const GREADER_SERVICES = {
  freshrss: {
    name: "FreshRSS",
    refused: "FreshRSS did not accept that username and API password. The API password is the one under Profile, not your login password.",
    unavailable: "FreshRSS's API is switched off. Whoever runs your FreshRSS turns it on under Authentication → Allow API access.",
  },
  theoldreader: {
    name: "The Old Reader",
    base: "https://theoldreader.com",
    refused: "The Old Reader did not accept that email and password. If you sign in there with Google or Facebook, set a password in its settings first.",
  },
  bazqux: {
    name: "BazQux",
    base: "https://bazqux.com",
    refused: "BazQux did not accept that email and password.",
    reasonHeader: "x-bq-loginerrorreason",
    reasons: {
      YearSubscriptionExpired: "BazQux says your subscription has expired, so it will not let other apps in.",
      FreeTrialExpired: "BazQux says your free trial has ended, so it will not let other apps in.",
    },
  },
} satisfies Record<string, GReaderService>;

const STARRED = "user/-/state/com.google/starred";

interface Subscription { id: string; title?: string; url?: string; htmlUrl?: string; categories?: { id: string; label?: string }[] }
interface Item { id: string; title?: string; published?: number; canonical?: { href: string }[]; alternate?: { href: string }[]; summary?: { content?: string }; content?: { content?: string }; author?: string; origin?: { streamId?: string; feedUrl?: string } }

export interface GReaderOptions {
  service: GReaderService;
  /** The server's API address (FreshRSS: https://host/api/greader.php). Fixed services know theirs. */
  base?: string;
  username: string;
  password: string;
  fetchImpl?: typeof fetch;
  /** Test seams: ids per page, items per contents request. */
  idsPage?: number;
  contentsBatch?: number;
}

export function greaderSource(opts: GReaderOptions): ReaderSource & { check(): Promise<void> } {
  const svc = opts.service;
  const base = (opts.base ?? svc.base ?? "").replace(/\/+$/, "");
  if (!base) throw new ImportServiceError(`${svc.name} needs your server's address.`);
  const idsPage = opts.idsPage ?? 1000;
  const contentsBatch = opts.contentsBatch ?? 250;
  let token: string | null = null;
  const streamFeed = new Map<string, string>();   // subscription id (feed/…) → feed address

  const login = async (): Promise<string> => {
    if (token) return token;
    const body = new URLSearchParams({ Email: opts.username, Passwd: opts.password, service: "reader", accountType: "HOSTED_OR_GOOGLE", client: "BuboReader" }).toString();
    const res = await apiFetch(svc.name, `${base}/accounts/ClientLogin`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "text/plain" }, body }, opts.fetchImpl);
    const reason = svc.reasonHeader ? res.headers.get(svc.reasonHeader) : null;
    if (reason && svc.reasons?.[reason]) throw new ImportAuthError(svc.reasons[reason]!);
    if (res.status === 503 && svc.unavailable) throw new ImportServiceError(svc.unavailable);
    const text = await res.text().catch(() => "");
    const auth = text.match(/^Auth=(.+)$/m)?.[1]?.trim();
    if (!res.ok || !auth) {
      if (res.status === 400 || res.status === 401 || res.status === 403 || /BadAuthentication|Unauthorized/i.test(text)) throw new ImportAuthError(svc.refused);
      throw new ImportServiceError(`${svc.name} answered with an error (HTTP ${res.status}).`);
    }
    token = auth;
    return token;
  };
  const read = async <T>(path: string, params: Record<string, string>, post?: URLSearchParams): Promise<T> => {
    const auth = { Authorization: `GoogleLogin auth=${await login()}` };
    const url = `${base}/reader/api/0/${path}?${new URLSearchParams({ ...params, output: "json" })}`;
    const res = post
      ? await apiFetch(svc.name, url, { method: "POST", headers: { ...auth, "Content-Type": "application/x-www-form-urlencoded" }, body: post.toString() }, opts.fetchImpl)
      : await apiFetch(svc.name, url, { headers: auth }, opts.fetchImpl);
    if (res.status === 401) throw new ImportAuthError(svc.refused);
    return apiJson<T>(svc.name, res);
  };

  const subscriptions = async (): Promise<ImportedFeed[]> => {
    const { subscriptions = [] } = await read<{ subscriptions?: Subscription[] }>("subscription/list", {});
    const out: ImportedFeed[] = [];
    for (const s of subscriptions) {
      if (!s.url) continue;
      streamFeed.set(s.id, s.url);
      const label = s.categories?.find(c => c.id.includes("/label/"));
      out.push({ url: s.url, title: s.title || s.url, siteUrl: s.htmlUrl || null, category: label ? (label.label || label.id.split("/label/")[1] || null) : null });
    }
    return out;
  };

  return {
    name: svc.name,
    async check() { await login(); },
    subscriptions,
    async starred(limit, onProgress): Promise<ImportedStar[]> {
      if (streamFeed.size === 0) await subscriptions().catch(() => []);
      const ids: string[] = [];
      let c: string | undefined;
      do {
        const page = await read<{ itemRefs?: { id: string }[]; continuation?: string }>("stream/items/ids", { s: STARRED, n: String(Math.min(idsPage, limit - ids.length)), ...(c ? { c } : {}) });
        for (const r of page.itemRefs ?? []) ids.push(r.id);
        c = page.continuation && page.continuation !== "0" ? page.continuation : undefined;
      } while (c && ids.length < limit);
      const want = ids.slice(0, limit);
      const out: ImportedStar[] = [];
      for (let i = 0; i < want.length; i += contentsBatch) {
        const form = new URLSearchParams();
        for (const id of want.slice(i, i + contentsBatch)) form.append("i", id);
        const { items = [] } = await read<{ items?: Item[] }>("stream/items/contents", {}, form);
        for (const it of items) {
          const url = it.canonical?.[0]?.href ?? it.alternate?.[0]?.href;
          if (!url) continue;
          const feedUrl = it.origin?.feedUrl ?? (it.origin?.streamId ? streamFeed.get(it.origin.streamId) : undefined) ?? null;
          // Short ids come back long from /contents; the short one names it for the summary only.
          const short = it.id.match(/item\/([0-9a-f]+)$/i)?.[1];
          out.push({ id: short ? String(BigInt(`0x${short}`)) : it.id, url, title: it.title ?? "", publishedAt: it.published ? new Date(it.published * 1000).toISOString() : null, feedUrl, content: it.content?.content ?? it.summary?.content ?? "", author: it.author ?? null });
        }
        onProgress?.(out.length);
      }
      return out;
    },
  };
}
