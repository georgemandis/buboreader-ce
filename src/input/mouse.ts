// SGR mouse reports (CSI < b ; x ; y M|m). Ink 7 has no mouse support but
// hands these to useInput verbatim (with the leading ESC stripped); several
// may arrive in one chunk during fast wheel scrolling.

export type MouseKind = "press" | "release" | "wheel-up" | "wheel-down";
export interface MouseReport { kind: MouseKind; button: number; col: number; row: number; shift: boolean; }

// 1000 = report press/release (wheel included), 1006 = SGR encoding. No
// motion tracking, so plain drags still reach the terminal where supported.
export const MOUSE_ON = "\x1b[?1000h\x1b[?1006h";
export const MOUSE_OFF = "\x1b[?1006l\x1b[?1000l";

const RE = /\[<(\d+);(\d+);(\d+)([Mm])/g;

export function parseMouseReports(input: string): MouseReport[] {
  const out: MouseReport[] = [];
  for (const m of input.matchAll(RE)) {
    const b = Number(m[1]);
    if (b & 32) continue; // motion
    const base = b & 3;
    const wheel = (b & 64) !== 0;
    const kind: MouseKind = wheel ? (base === 0 ? "wheel-up" : "wheel-down") : m[4] === "M" ? "press" : "release";
    out.push({ kind, button: wheel ? 64 + base : base, col: Number(m[2]) - 1, row: Number(m[3]) - 1, shift: (b & 4) !== 0 });
  }
  return out;
}

// True when a stdin chunk is (only) SGR mouse reports, with or without the
// leading ESC. Key handlers use this to skip chunks the MouseProvider owns.
export function isMouseReport(input: string): boolean {
  return /^(?:\x1b?\[<\d+;\d+;\d+[Mm])+$/.test(input);
}
