import { useEffect, useState } from "react";
import { useStdout } from "ink";

// Live terminal size. Ink re-lays out its existing tree on 'resize', but React
// components that read stdout.columns/rows during render would otherwise keep
// stale values until something else re-rendered them.
//
// When the window gets smaller, Ink first draws the frame laid out for the old
// size, before the app has redrawn at the new one. A frame taller than the
// window scrolls it, and Ink, which draws each frame as the changes from the
// last, then leaves those old lines on screen above the header until something
// clears it. So once the app has redrawn at the smaller size, the screen is
// cleared and drawn again whole. Found by Bombadil (bombadil/README.md).
// A repaint owed is never dropped: the window made smaller and then, within
// the wait, larger again still has the old lines on it, so the wait starts
// over from the newest size and the repaint comes after it. It outlives the
// component that asked for it (Ink drops a write once the app is unmounted).
const shown = new WeakMap<object, { columns: number; rows: number }>();
const owed = new WeakMap<object, ReturnType<typeof setTimeout>>();
/** Long enough for Ink to have drawn the app's frame at the new size (it draws at most 30 frames a second). */
export const REPAINT_AFTER_MS = 80;

export function useTerminalSize(): { columns: number; rows: number } {
  const { stdout, write } = useStdout();
  const read = () => ({ columns: stdout?.columns ?? 80, rows: stdout?.rows ?? 24 });
  const [size, setSize] = useState(read);
  useEffect(() => {
    if (!stdout) return;
    const onResize = () => setSize(read());
    stdout.on("resize", onResize);
    return () => { stdout.off("resize", onResize); };
  }, [stdout]);
  useEffect(() => {
    if (!stdout) return;
    // Every component that asks for the size runs this; only the first for each new size repaints.
    const before = shown.get(stdout);
    if (before && before.columns === size.columns && before.rows === size.rows) return;
    shown.set(stdout, size);
    if (!before) return;
    const smaller = size.columns < before.columns || size.rows < before.rows;
    const pending = owed.get(stdout);
    if (!smaller && pending === undefined) return;
    if (pending !== undefined) clearTimeout(pending);
    owed.set(stdout, setTimeout(() => { owed.delete(stdout); write("\x1b[2J\x1b[H"); }, REPAINT_AFTER_MS));
  }, [stdout, size.columns, size.rows]);
  return size;
}
