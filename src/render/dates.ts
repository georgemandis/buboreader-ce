// Dates as the reader shows them: a compact age in lists, a human date in
// the article header.

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** SQLite's CURRENT_TIMESTAMP ("YYYY-MM-DD HH:MM:SS", no zone) is UTC; make Date agree whatever the process TZ. */
export function parseStamp(iso: string): Date {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})(\.\d+)?$/.exec(iso);
  return new Date(m ? `${m[1]}T${m[2]}${m[3] ?? ""}Z` : iso);
}

/** `12m`, `3h`, `2d`, `4mo`, `2y`; "" for an unparseable date. */
export function relativeAge(iso: string, now: Date = new Date()): string {
  const t = parseStamp(iso).getTime();
  if (Number.isNaN(t)) return "";
  const minutes = Math.max(0, Math.floor((now.getTime() - t) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d`;
  if (days < 365) return `${Math.floor(days / 30)}mo`;
  return `${Math.floor(days / 365)}y`;
}

/** `Nov 13, 2026` (UTC); "" for an unparseable date. */
export function humanDate(iso: string): string {
  const d = parseStamp(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}`;
}

/** `2d ago (Nov 13, 2026)`. */
export function articleDate(iso: string, now: Date = new Date()): string {
  const age = relativeAge(iso, now);
  return age ? `${age} ago (${humanDate(iso)})` : "";
}
