import { runtime } from "../runtime";
import React, { useMemo, useEffect, useRef, createContext, useContext } from "react";
import { Text, Box, type DOMElement } from "ink";
import { useClickable } from "../input/mouse-context";
import { marked, type Tokens } from "marked";
import { markedTerminal } from "marked-terminal";
import wrapAnsi from "wrap-ansi";
import stringWidth from "string-width";
import { plural } from "./plural";

// Styling that takes no room on screen: SGR codes and OSC 8 link wrappers.
const CODES = String.raw`(?:\x1b\[[0-9;]*m|\x1b\]8;;[^\x07\x1b]*(?:\x07|\x1b\\))*`;
const LEADING_SPACE = new RegExp(`^(${CODES}) +`), TRAILING_SPACE = new RegExp(` +(${CODES})$`), ONLY_CODES = new RegExp(`^${CODES}$`);

/**
 * One source line, wrapped. The wrapper is told not to trim, so that indented
 * code and nested lists keep their shape; the price is that the space at each
 * break stays, on the end of one line or the start of the next (where prose
 * then looks indented by a letter). That space belongs to neither line: it
 * goes, and so does a continuation line that was nothing but it. The first
 * line's own indentation is the author's and is never touched.
 */
function wrapOne(line: string, width: number): string[] {
  const parts = wrapAnsi(line, width, { hard: true, trim: false }).split("\n");
  if (parts.length === 1) return parts;
  return parts
    .map((p, i) => (i > 0 ? p.replace(LEADING_SPACE, "$1") : p))
    .map((p, i) => (i < parts.length - 1 ? p.replace(TRAILING_SPACE, "$1") : p))
    .filter((p, i) => i === 0 || !ONLY_CODES.test(p));
}

// Wrap each rendered line to `width`; a bullet or numbered item keeps a
// hanging indent so its continuation lines sit under the text, not the marker.
export function wrapLines(rendered: string, width: number): string[] {
  const out: string[] = [];
  for (const line of rendered.split("\n")) {
    const plain = line.replace(/\x1b\[[0-9;]*m/g, "");
    const m = plain.match(/^(\s*)(?:[*•\-]|\d+\.)\s+/);
    const at = m ? line.indexOf(m[0]) : -1;
    if (!m || at === -1) { out.push(...wrapOne(line, width)); continue; }
    // The marker stays on the first line; the item's text wraps once at the
    // narrower width, so nothing is ever re-joined (a hard-broken URL stays whole).
    const prefix = line.slice(0, at + m[0].length);
    const text = line.slice(at + m[0].length);
    const indent = stringWidth(m[0]);
    const body = wrapOne(text, Math.max(10, width - indent));
    out.push(prefix + body[0], ...body.slice(1).map(l => " ".repeat(indent) + l));
  }
  return out;
}
import chalk from "chalk";

// How links render in articles:
//   "urls"      → `text (https://…)`, the URL visible and underlined
//   "clickable" → just `text`, wrapped in an OSC 8 hyperlink the terminal
//                 opens on (Cmd/Ctrl+)click; the URL itself is hidden
export type LinkMode = "urls" | "clickable";
export const LinkModeContext = createContext<LinkMode>("urls");
export const useLinkMode = () => useContext(LinkModeContext);

// marked.parse is synchronous, so the mode of the parse in progress can live
// in a module variable that the renderer override reads.
let activeLinkMode: LinkMode = "urls";

marked.use(markedTerminal({
  link: chalk.whiteBright.bold,
  href: chalk.whiteBright.bold.underline,
}) as any);

marked.use({
  renderer: {
    // marked-terminal's `text` ignores a text token's inline tokens, which is
    // what tight list items (and footnote lists) are made of, so links inside
    // bullets came out as raw `[text](url)`. Render the inline tokens instead.
    text(token: Tokens.Text | Tokens.Escape) {
      const t = token as Tokens.Text;
      if (t.tokens && t.tokens.length > 0) return this.parser.parseInline(t.tokens);
      return false;
    },
    // Headings: bold, without the # marks marked-terminal would print.
    heading(token: Tokens.Heading) {
      return chalk.bold(this.parser.parseInline(token.tokens)) + "\n\n";
    },
    // Our own link rendering, independent of marked-terminal's environment
    // sniffing (the server has no TERM_PROGRAM, so it never saw hyperlinks).
    link(token: Tokens.Link) {
      const text = this.parser.parseInline(token.tokens);
      const href = token.href;
      if (activeLinkMode === "clickable") {
        return `\x1b]8;;${href}\x07${chalk.whiteBright.bold.underline(text || href)}\x1b]8;;\x07`;
      }
      const hasText = text && text !== href;
      return chalk.whiteBright.bold(hasText ? `${text} (${chalk.underline(href)})` : chalk.underline(href));
    },
  },
});

// Cache rendered markdown to avoid re-parsing on every navigation (keyed by
// link mode as well as source).
const renderCache = new Map<string, string>();
const MAX_CACHE_SIZE = 50;

export function renderMarkdown(markdown: string, opts: { links?: LinkMode } = {}): string {
  const mode = opts.links ?? "urls";
  const cacheKey = `${mode}\u0000${markdown}`;
  const cached = renderCache.get(cacheKey);
  if (cached !== undefined) return cached;

  activeLinkMode = mode;
  const rendered = marked.parse(markdown, { async: false }) as string;

  // Evict oldest entries if cache is full
  if (renderCache.size >= Math.max(MAX_CACHE_SIZE, runtime.cacheSize)) {
    const firstKey = renderCache.keys().next().value;
    if (firstKey !== undefined) renderCache.delete(firstKey);
  }
  renderCache.set(cacheKey, rendered);
  return rendered;
}

interface ContentRendererProps {
  markdown: string;
  width?: number;
  height?: number;
  scrollOffset?: number;
  onClampedOffset?: (offset: number) => void;
  onImageClick?: (n: number) => void;
  onLinkClick?: (url: string) => void;
}

const URL_RE = /https?:\/\/[^\s)\]>"']+/;

export function ContentRenderer({ markdown, width, height, scrollOffset = 0, onClampedOffset, onImageClick, onLinkClick }: ContentRendererProps) {
  // All hooks run unconditionally, before any early return. Posts with empty
  // content (or no height) must not change the hook count between renders, or
  // React throws "Rendered fewer/more hooks than expected" mid-navigation.
  const linkMode = useLinkMode();
  const rendered = useMemo(() => (markdown ? renderMarkdown(markdown, { links: linkMode }) : ""), [markdown, linkMode]);

  // Split into VISUAL lines for scrolling: marked-terminal wraps at its own
  // width, so pre-wrap to ours (ANSI-aware) or Ink re-wraps long lines and the
  // scroll math under-counts, leaving the end unreachable in narrow panes.
  const lines = useMemo(() => (width ? wrapLines(rendered, width) : rendered.split("\n")), [rendered, width]);
  const totalLines = lines.length;
  const visibleHeight = height ? height - 2 : totalLines; // reserve 2 lines for scroll indicators
  const maxOffset = Math.max(0, totalLines - visibleHeight);
  const clampedOffset = Math.max(0, Math.min(scrollOffset, maxOffset));

  const visibleLines = lines.slice(clampedOffset, clampedOffset + visibleHeight);

  // Mouse: a click on a "[image N …]" placeholder line opens that image.
  // (Hooks stay above the early returns below — rules of hooks.)
  const contentRef = useRef<DOMElement>(null);
  useClickable(contentRef, {
    onClick: (local) => {
      const line = (visibleLines[local.y] ?? "").replace(/\x1b\[[0-9;]*m/g, "").replace(/\x1b\]8;;.*?\x07/g, "");
      const m = line.match(/\[image (\d+)/);
      if (m && onImageClick) { onImageClick(Number(m[1])); return; }
      const u = line.match(URL_RE);
      if (u && onLinkClick) onLinkClick(u[0].replace(/[.,;:]+$/, ""));
    },
  });

  // Sync clamped offset back to parent so state doesn't stay at an unclamped value
  useEffect(() => {
    if (markdown && height && onClampedOffset && clampedOffset !== scrollOffset) {
      onClampedOffset(clampedOffset);
    }
  }, [markdown, height, clampedOffset, scrollOffset, onClampedOffset]);

  if (!markdown) {
    return <Text dimColor>(no content)</Text>;
  }

  if (!height) {
    return (
      <Box flexDirection="column" width={width}>
        <Text>{rendered}</Text>
      </Box>
    );
  }


  const hasMoreAbove = clampedOffset > 0;
  const hasMoreBelow = clampedOffset + visibleHeight < totalLines;

  return (
    <Box flexDirection="column" width={width} height={height}>
      <Box height={1}>
        {hasMoreAbove ? (
          <Text dimColor>↑ {plural(clampedOffset, "line")} above</Text>
        ) : (
          <Text> </Text>
        )}
      </Box>
      <Box ref={contentRef} flexDirection="column" height={visibleHeight} overflowY="hidden">
        <Text>{visibleLines.join("\n")}</Text>
      </Box>
      <Box height={1}>
        {hasMoreBelow ? (
          <Text dimColor>↓ {plural(totalLines - clampedOffset - visibleHeight, "line")} below</Text>
        ) : (
          <Text> </Text>
        )}
      </Box>
    </Box>
  );
}
