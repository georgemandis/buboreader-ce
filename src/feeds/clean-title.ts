// Normalize a feed item title for display and search. Some feeds (seen on
// kottke.org, Aug 2026) ship titles with leading/trailing whitespace, runs of
// spaces or newlines, and double-encoded HTML entities such as "&#8220;" that
// survive XML parsing. Titles are plain text, so decoding entities is safe.

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ",
  ldquo: "\u201c", rdquo: "\u201d", lsquo: "\u2018", rsquo: "\u2019",
  hellip: "\u2026", mdash: "\u2014", ndash: "\u2013", laquo: "\u00ab", raquo: "\u00bb",
  copy: "\u00a9", reg: "\u00ae", trade: "\u2122", middot: "\u00b7", bull: "\u2022",
};

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, body: string) => {
    if (body[0] === "#") {
      const cp = body[1].toLowerCase() === "x" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : match;
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? match;
  });
}

export function cleanTitle(raw: string): string {
  // Decode twice to also handle double-encoded input ("&amp;#8220;").
  const decoded = decodeEntities(decodeEntities(raw));
  return decoded.replace(/[\s\u00a0\u200b\ufeff]+/g, " ").trim();
}
