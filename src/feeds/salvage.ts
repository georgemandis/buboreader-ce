// A feed whose file was cut off part-way (a publisher's truncated upload, a
// generator that died mid-write) is not well-formed XML, so a strict parse
// gives nothing at all, although every post before the cut is intact. This
// repairs only that case: the document stops before its root element closes.
// A document that closes properly and is malformed some other way is left
// alone and reported as the error it is.

const ROOTS: { open: RegExp; item: string; close: string; tail: string }[] = [
  { open: /<rss[\s>]/i, item: "</item>", close: "</rss>", tail: "</channel></rss>" },
  { open: /<rdf:RDF[\s>]/i, item: "</item>", close: "</rdf:RDF>", tail: "</rdf:RDF>" },
  { open: /<feed[\s>]/i, item: "</entry>", close: "</feed>", tail: "</feed>" },
];

/** The document cut back to its last complete item and closed, or null when it is not a cut-off feed with at least one complete item. */
export function salvageTruncated(xml: string): string | null {
  const root = ROOTS.find(r => r.open.test(xml));
  if (!root) return null;
  const last = xml.lastIndexOf(root.item);
  if (last === -1) return null;                                   // not one whole post to keep
  const end = last + root.item.length;
  if (xml.indexOf(root.close, end) !== -1) return null;           // it closes: whatever is wrong, it is not a cut-off file
  return xml.slice(0, end) + "\n" + root.tail;
}
