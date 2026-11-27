// Why a fetch failed, as one word the state machine and the report can group
// by. Pure: a status number and the raw error string in, a kind out.

export type FailureKind =
  | "gone" | "blocked" | "rate_limited" | "server_error" | "http_other"
  | "dns" | "tls" | "timeout" | "refused" | "redirect" | "not_feed" | "other";

export const FAILURE_KINDS: FailureKind[] = ["gone", "blocked", "rate_limited", "server_error", "http_other", "dns", "tls", "timeout", "refused", "redirect", "not_feed", "other"];

const PATTERNS: [FailureKind, RegExp][] = [
  ["redirect", /redirect/i],
  ["not_feed", /Non-whitespace before first tag|Feed not recognized|Unexpected end|Attribute without value|Unclosed|Invalid character|Unencoded|Unquoted|Unexpected close tag|not a feed/i],
  ["dns", /ENOTFOUND|EAI_AGAIN|getaddrinfo|\bDNS\b|FailedToResolve|resolve/i],
  ["tls", /certificate|\bTLS\b|\bSSL\b|handshake|CERT_/i],
  ["timeout", /timed out|TimeoutError|ETIMEDOUT|timeout/i],
  ["refused", /ECONNREFUSED|ECONNRESET|Unable to connect|EHOSTUNREACH|ENETUNREACH|socket hang up|ConnectionRefused|ConnectionClosed|EPIPE/i],
];

export function kindForStatus(status: number): FailureKind {
  if (status === 404 || status === 410) return "gone";
  if (status === 401 || status === 403) return "blocked";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server_error";
  return "http_other";
}

export function classifyFailure(r: { error: string | null; status: number | null }): FailureKind | null {
  if (r.error == null) return null;
  const m = /^HTTP (\d{3})$/.exec(r.error.trim());
  const status = m ? parseInt(m[1], 10) : r.status;
  // An HTTP status with a parse error (status 200 but the body was HTML) is not an HTTP failure.
  if (m || (status != null && status >= 400)) return kindForStatus(status as number);
  for (const [kind, re] of PATTERNS) if (re.test(r.error)) return kind;
  return "other";
}

/** Lower-cased hostname of a URL; "" when the URL does not parse. */
export function hostOf(url: string): string {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ""; }
}

/** Human text for a kind, for the Feeds screen and the report. */
export function kindLabel(kind: string | null | undefined): string {
  switch (kind) {
    case "gone": return "HTTP 404 or gone";
    case "blocked": return "blocked (HTTP 403)";
    case "rate_limited": return "rate limited (HTTP 429)";
    case "server_error": return "server error";
    case "http_other": return "HTTP error";
    case "dns": return "DNS lookup failed";
    case "tls": return "certificate problem";
    case "timeout": return "timed out";
    case "refused": return "connection refused";
    case "redirect": return "redirect loop";
    case "not_feed": return "not a feed";
    default: return "failed";
  }
}
