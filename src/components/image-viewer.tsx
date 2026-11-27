import { tooLargeForHost, readDimensions, decodeQueue, TOO_LARGE_MESSAGE } from "../images/limits";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Box, Text, useApp, useStdout } from "ink";
import type { ArticleImage } from "../render/images";
import type { ImageProtocol } from "../images/terminal-caps";
import { fetchImage, type FetchedImage } from "../images/fetch";
import { decodeImage, downscale, fitToCells, renderHalfBlocks } from "../images/decode";
import { kittyPngSequence, kittyRgbSequence, kittyDeleteAll, iterm2Sequence } from "../images/protocols";
import wrapAnsi from "wrap-ansi";
import { useTheme } from "../theme/context";
import { useChrome } from "./chrome";

const VIEWER_HINTS = [{ key: "n/p", label: "next/prev", priority: 1 }, { key: "b", label: "blocks", priority: 6 }, { key: "Esc/u", label: "close", priority: 0 }];

interface ImageViewerProps {
  images: ArticleImage[];
  index: number;
  width: number;      // cells available for the image
  height: number;     // rows available for the image (below the 2 header lines)
  protocol: ImageProtocol;
  top: number;        // absolute 0-based row of the image area (for kitty/iterm2)
  left: number;       // absolute 0-based column of the image area
}

type Prepared =
  | { kind: "lines"; lines: string[] }
  | { kind: "sequence"; sequence: string; rows: number }
  | { kind: "error"; message: string };

// Small session cache of fetched bytes so cycling back is instant.
const fetchCache = new Map<string, FetchedImage | null>();
const MAX_CACHE = 8;
async function cachedFetch(url: string): Promise<FetchedImage | null> {
  if (fetchCache.has(url)) return fetchCache.get(url)!;
  const r = await fetchImage(url);
  if (fetchCache.size >= MAX_CACHE) fetchCache.delete(fetchCache.keys().next().value!);
  fetchCache.set(url, r);
  return r;
}

const MAX_PIXEL_WIDTH = 1200; // cap raw pixel data sent to the terminal
const MAX_ALT_LINES = 3;

// Overwrite a rectangle with spaces (cursor saved/restored). iTerm2 images
// live in the cells, and Ink's incremental renderer only rewrites rows whose
// text changed, so the rectangle is erased explicitly before Ink's next frame.
export function eraseRectSequence(top: number, left: number, rows: number, cols: number): string {
  let out = "\x1b7\x1b[0m";
  for (let r = 0; r < rows; r++) out += `\x1b[${top + r + 1};${left + 1}H${" ".repeat(cols)}`;
  return out + "\x1b8";
}

// "image N of M:" plus the alt text wrapped over at most MAX_ALT_LINES lines,
// then the caption (title attribute or figcaption) on its own line(s).
export function headerLines(index: number, total: number, alt: string, width: number, caption?: string): string[] {
  const count = `image ${index + 1} of ${total}`;
  const clip = (text: string, max: number) => {
    const wrapped = wrapAnsi(text, Math.max(10, width), { hard: true, trim: true }).split("\n");
    const lines = wrapped.slice(0, max);
    if (wrapped.length > max) lines[max - 1] = lines[max - 1].slice(0, Math.max(0, width - 1)) + "…";
    return lines;
  };
  let out: string[];
  if (!alt) out = [count];
  else if (`${count}: ${alt}`.length <= width) out = [`${count}: ${alt}`];
  else out = [`${count}:`, ...clip(alt, MAX_ALT_LINES)];
  if (caption && caption !== alt) out.push(...clip(`“${caption}”`, 2));
  return out;
}
const CELL_PX: [number, number] = [8, 16]; // assumed cell size for native-size capping

function prepare(img: FetchedImage, protocol: ImageProtocol, width: number, height: number): Prepared {
  // A session host declines the largest images: decoding is synchronous and every reader in the host would wait for it.
  if (tooLargeForHost(img.bytes)) return { kind: "error", message: TOO_LARGE_MESSAGE };
  if (protocol === "iterm2") {
    // The terminal decodes the file itself; only its size is needed, and the header has it.
    const size = readDimensions(img.bytes) ?? decodeImage(img.bytes, img.mediaType);
    const fit = size ? fitToCells(size.width, size.height, width, height, { cellPx: CELL_PX }) : { cols: width, rows: height };
    return { kind: "sequence", sequence: iterm2Sequence(img.bytes, fit.cols, fit.rows), rows: fit.rows };
  }
  const decoded = decodeImage(img.bytes, img.mediaType);
  if (!decoded) return { kind: "error", message: `Can't render ${img.mediaType || "this format"} here. Open the link instead.` };
  if (protocol === "kitty") {
    const fit = fitToCells(decoded.width, decoded.height, width, height, { cellPx: CELL_PX });
    const isPng = img.bytes[0] === 0x89 && img.bytes[1] === 0x50;
    if (isPng && img.bytes.length <= 3 * 1024 * 1024) return { kind: "sequence", sequence: kittyPngSequence(img.bytes, fit.cols, fit.rows), rows: fit.rows };
    const scale = Math.min(1, MAX_PIXEL_WIDTH / decoded.width);
    const small = downscale(decoded, Math.round(decoded.width * scale), Math.round(decoded.height * scale));
    return { kind: "sequence", sequence: kittyRgbSequence(small, fit.cols, fit.rows), rows: fit.rows };
  }
  const fit = fitToCells(decoded.width, decoded.height, width, height);
  const small = downscale(decoded, fit.cols, fit.rows * 2);
  return { kind: "lines", lines: renderHalfBlocks(small) };
}

export function ImageViewer({ images, index, width, height, protocol, top, left }: ImageViewerProps) {
  useChrome({ hints: VIEWER_HINTS });
  const image = images[index];
  const extraHeaderRows = image ? headerLines(index, images.length, image.alt, width, image.caption).length - 1 : 0;
  const imageRows = Math.max(1, height - extraHeaderRows);
  const imageTop = top + extraHeaderRows;
  const [state, setState] = useState<{ url: string; prepared: Prepared } | { url: string; prepared: null }>({ url: image?.url ?? "", prepared: null });
  const { stdout } = useStdout();
  const { waitUntilRenderFlush } = useApp();
  const theme = useTheme();

  useEffect(() => {
    let cancelled = false;
    setState({ url: image.url, prepared: null });
    (async () => {
      const fetched = await cachedFetch(image.url);
      if (cancelled) return;
      const prepared: Prepared = fetched ? await decodeQueue.run(() => prepare(fetched, protocol, width, imageRows)) : { kind: "error", message: "Couldn't fetch this image." };
      if (cancelled) return;
      setState({ url: image.url, prepared });
    })();
    return () => { cancelled = true; };
  }, [image?.url, protocol, width, imageRows]);

  // Kitty/iTerm2: draw after Ink has flushed the frame that reserves the rows,
  // positioned absolutely; DECSC/DECRC keeps Ink's cursor bookkeeping intact.
  const prepared = state.url === image?.url ? state.prepared : null;
  const drawnRect = useRef<{ top: number; left: number; rows: number; cols: number; protocol: ImageProtocol } | null>(null);
  useEffect(() => {
    if (!prepared || prepared.kind !== "sequence" || !stdout) return;
    let cancelled = false;
    (async () => {
      try { await Promise.race([waitUntilRenderFlush(), new Promise(r => setTimeout(r, 80))]); } catch {}
      if (cancelled) return;
      stdout.write(`\x1b7\x1b[${imageTop + 1};${left + 1}H${prepared.sequence}\x1b8`);
      drawnRect.current = { top: imageTop, left, rows: prepared.rows, cols: width, protocol };
    })();
    return () => { cancelled = true; };
  }, [prepared, imageTop, left, protocol, stdout]);

  // Cleanup runs in the layout phase, i.e. before Ink writes the next frame:
  // Kitty placements are deleted; iTerm2 cells are blanked so nothing of the
  // old image survives a cycle or close (Ink only rewrites changed rows).
  useLayoutEffect(() => () => {
    const d = drawnRect.current;
    if (!d || !stdout) return;
    stdout.write(d.protocol === "kitty" ? kittyDeleteAll() : eraseRectSequence(d.top, d.left, d.rows, d.cols));
    drawnRect.current = null;
  }, [prepared, imageTop, left, protocol, stdout]);

  if (!image) return null;
  const header = headerLines(index, images.length, image.alt, width, image.caption);
  return (
    <Box flexDirection="column" width={width} height={height + 2} overflowY="hidden">
      {header.map((l, i) => <Text key={i} bold={i === 0} wrap="truncate-end">{l}</Text>)}
      <Text dimColor wrap="truncate-end">{image.url}</Text>
      {!prepared && <Text dimColor>Loading image…</Text>}
      {prepared?.kind === "error" && <Text color={theme.error}>{prepared.message}</Text>}
      {prepared?.kind === "lines" && prepared.lines.map((l, i) => <Text key={i}>{l}</Text>)}
      {prepared?.kind === "sequence" && Array.from({ length: prepared.rows }, (_, i) => <Text key={i}> </Text>)}
    </Box>
  );
}
