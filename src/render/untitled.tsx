import { createContext, useContext } from "react";

// A post whose feed gave it no title. The parser stores "(untitled)" for it;
// by default that is what lists show. A member can ask for the start of the
// post's text instead (Settings → Appearance), which suits microblogs and link
// blogs where nothing has a title.

export const UNTITLED = "(untitled)";
export type UntitledMode = "label" | "text";
export const UNTITLED_TEXT_MAX = 60;

export const UntitledContext = createContext<UntitledMode>("label");
export const useUntitledMode = () => useContext(UntitledContext);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", mdash: "—", ndash: "–", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

/** HTML to one line of plain text: tags and scripts go, common entities decode, whitespace collapses. */
export function plainText(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n) || 32))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16) || 32))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m)
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * An excerpt is the first few hundred characters of a post's HTML, so it can
 * stop anywhere: inside a tag, an entity, or a style block. Drop the broken
 * tail, then read it as text. A whole body never goes through here: there a
 * lone "<" is something the author typed.
 */
export function excerptText(html: string): string {
  return plainText(html
    .replace(/<(script|style)\b(?![\s\S]*<\/\1>)[\s\S]*$/i, " ")   // a block that never closes
    .replace(/<[a-zA-Z\/!][^>]*$/, " ")                              // a tag cut off mid-way
    .replace(/&#?\w*$/, ""));                                        // an entity cut off mid-way
}

/** The first words of `text`, whole words where possible, at most `max` characters with an ellipsis. */
function startOf(text: string, max: number): string {
  if (text.length <= max) return text;
  const slice = text.slice(0, max - 1);
  const space = slice.lastIndexOf(" ");
  return (space > max / 2 ? slice.slice(0, space) : slice).replace(/[\s,;:.–—-]+$/, "") + "…";
}

/** What to show as a post's title. A real title always wins; an empty one follows the member's setting. */
export function postTitle(post: { title?: string | null; summary?: string | null; content?: string | null; excerpt?: string | null }, mode: UntitledMode): string {
  const title = (post.title ?? "").trim();
  if (title && title !== UNTITLED) return title;
  if (mode === "text") {
    // A list row carries no summary or content, only a short excerpt (db/queries.ts).
    const text = plainText(post.summary || "") || plainText(post.content || "") || excerptText(post.excerpt || "");
    if (text) return startOf(text, UNTITLED_TEXT_MAX);
  }
  return UNTITLED;
}
