// Terminal graphics capability detection.
//
// We write three queries and read what comes back through Ink's useInput
// (which strips the leading ESC and may split sequences into fragments):
//   CSI > q      XTVERSION  -> DCS > | <name> ST   (iTerm2, WezTerm, mintty…)
//   APC G … q    Kitty graphics query -> APC G i=31;OK ST
//   CSI c        DA1 -> CSI ? <attrs> c   (every terminal answers; ";4" = sixel)
// DA1 goes last so its reply marks the end of the probe.

export interface TerminalCaps {
  kitty: boolean;
  iterm2: boolean;
  sixel: boolean;
  da1: boolean;
  terminalName: string;
}

export type ImageProtocol = "kitty" | "iterm2" | "halfblock";

export const PROBE_SEQUENCE = "\x1b[>q" + "\x1b_Gi=31,s=1,v=1,a=q,t=d,f=24;AAAA\x1b\\" + "\x1b[c";

const ITERM2_COMPATIBLE = /^(iTerm2|WezTerm|mintty|Rio|Konsole)\b/i;

export function parseProbeReplies(text: string): TerminalCaps {
  const kitty = /Gi=31;OK/.test(text);
  const xt = text.match(/>\|([^\x1b\\\x07]*)/);
  const terminalName = xt ? xt[1].trim() : "";
  const da1 = text.match(/\[\?([\d;]*)c/);
  const attrs = da1 ? da1[1].split(";") : [];
  return {
    kitty,
    iterm2: ITERM2_COMPATIBLE.test(terminalName),
    sixel: attrs.includes("4"),
    da1: da1 !== null,
    terminalName,
  };
}

export function chooseProtocol(caps: TerminalCaps, env: Record<string, string | undefined>): ImageProtocol {
  if (caps.kitty) return "kitty";
  if (caps.iterm2) return "iterm2";
  if (env.KITTY_WINDOW_ID) return "kitty";
  if (/^(iTerm\.app|WezTerm|vscode)$/i.test(env.TERM_PROGRAM ?? "")) return "iterm2";
  return "halfblock";
}

// The single-process TUI's result, filled in by the loading-screen probe. A
// session host gives each reader their own store instead (protocol-context.tsx);
// components reach whichever applies through useProtocolStore().
let detected: ImageProtocol | null = null;
export const defaultProtocolStore = {
  get: (): ImageProtocol => detected ?? chooseProtocol(parseProbeReplies(""), process.env),
  set: (p: ImageProtocol): void => { detected = p; },
  env: (): Record<string, string | undefined> => process.env,
};
export function setDetectedProtocol(p: ImageProtocol): void { defaultProtocolStore.set(p); }
export function getDetectedProtocol(): ImageProtocol { return defaultProtocolStore.get(); }
