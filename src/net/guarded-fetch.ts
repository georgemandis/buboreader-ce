import { lookup } from "dns/promises";
import { isIP } from "net";

// Every address the server fetches on a reader's behalf (feeds, OPML files,
// images in posts) goes through here. It must be a public address: never the
// machine itself, its private network, or the hosting provider's internal one.
// Each redirect is checked again before it is followed.
//
// A server on a home network that should read feeds from that network (a
// Bubo Reader CE box, say) sets BUBO_ALLOW_PRIVATE_ADDRESSES=1.
//
// What this does not stop: a name that resolves to a public address when
// checked and a private one a moment later, when fetched. Narrowing that needs
// connecting to the checked address itself, which fetch() does not offer.

export class NotPublicError extends Error {
  /** Words for the reader, not a fault: a command that throws it exits 1 (command-exit.ts). */
  readonly readerMistake = true;
  constructor(public readonly url: string) {
    super("That address is not on the public internet, so Bubo will not fetch it.");
    this.name = "NotPublicError";
  }
}

const MAX_REDIRECTS = 5;

function v4Private(a: number, b: number, c: number): boolean {
  return a === 0 || a === 10 || a === 127 || a >= 224          // this network, private, loopback, multicast and reserved
    || (a === 100 && b >= 64 && b <= 127)                       // carrier-grade NAT
    || (a === 169 && b === 254)                                 // link-local (cloud metadata lives here)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 192 && b === 0 && (c === 0 || c === 2))           // IETF protocol assignments (192.0.0.0/24) and documentation (192.0.2.0/24): the rest of 192.0 is public
    || (a === 198 && (b === 18 || b === 19))                    // benchmarking
    || (a === 198 && b === 51 && c === 100)                     // documentation
    || (a === 203 && b === 0 && c === 113);                     // documentation
}

/** Whether an IP address is anywhere but the public internet. Not an IP address at all counts as private. */
export function addressIsPrivate(ip: string): boolean {
  const kind = isIP(ip);
  if (kind === 4) { const [a, b, c] = ip.split(".").map(Number); return v4Private(a!, b!, c!); }
  if (kind !== 6) return true;
  const lower = ip.toLowerCase();
  // An IPv4 address written as IPv6 (::ffff:a.b.c.d or ::ffff:hhhh:hhhh) is judged as IPv4.
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return addressIsPrivate(mapped[1]!);
  const mappedHex = lower.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (mappedHex) { const hi = parseInt(mappedHex[1]!, 16), lo = parseInt(mappedHex[2]!, 16); return v4Private(hi >> 8, hi & 255, lo >> 8); }
  if (lower === "::" || lower === "::1") return true;
  const first = parseInt(lower.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00     // unique local (fc00::/7; a hosting provider's private network)
    || (first & 0xffc0) === 0xfe80       // link-local
    || (first & 0xff00) === 0xff00       // multicast
    || lower.startsWith("64:ff9b:")      // NAT64: an IPv4 address in disguise
    || lower.startsWith("2001:db8:");    // documentation
}

export interface GuardOptions {
  /** Let private addresses through (BUBO_ALLOW_PRIVATE_ADDRESSES=1 when not given). */
  allowPrivate?: boolean;
  /** Test seams. */
  resolve?: (host: string) => Promise<string[]>;
  fetchImpl?: typeof fetch;
}

const systemResolve = async (host: string): Promise<string[]> => (await lookup(host, { all: true, verbatim: true })).map(a => a.address);
export const privateAllowed = (): boolean => process.env.BUBO_ALLOW_PRIVATE_ADDRESSES === "1";

async function check(url: URL, opts: GuardOptions): Promise<void> {
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new NotPublicError(url.href);
  if (opts.allowPrivate ?? privateAllowed()) return;
  const host = url.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try { addresses = isIP(host) ? [host] : await (opts.resolve ?? systemResolve)(host); }
  catch { return; }   // a name that does not resolve fails in fetch() with its usual message
  if (addresses.length === 0 || addresses.some(addressIsPrivate)) throw new NotPublicError(url.href);
}

/**
 * fetch(), for an address a reader supplied. Throws NotPublicError for a
 * private destination (first hop or any redirect). Redirects are followed
 * here, at most five; the response's `url` is where it ended.
 */
export async function guardedFetch(input: string, init: RequestInit = {}, opts: GuardOptions = {}): Promise<Response> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  let url: URL;
  try { url = new URL(input); } catch { throw new NotPublicError(input); }
  for (let hop = 0; ; hop++) {
    await check(url, opts);
    const res = await fetchImpl(url.href, { ...init, redirect: "manual" });
    const location = res.status >= 300 && res.status < 400 ? res.headers.get("location") : null;
    if (!location) {
      if (res.url !== url.href) Object.defineProperty(res, "url", { value: url.href });
      return res;
    }
    if (hop >= MAX_REDIRECTS) throw new Error(`Too many redirects (more than ${MAX_REDIRECTS}).`);
    url = new URL(location, url);
  }
}
