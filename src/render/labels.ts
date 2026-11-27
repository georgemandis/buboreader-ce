// Text a person typed, made safe to print and short enough to show.

// CSI/OSC/other ESC sequences, then C0/C1 controls and Unicode format
// characters (bidi overrides, zero-width joiners…). Member text is shown on
// the admin's terminal, so nothing that steers a terminal may survive.
const ESCAPES = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]/g;
const CONTROL = /[\x00-\x09\x0b-\x1f\x7f-\x9f]|\p{Cf}/gu;
export const DISPLAY_NAME_MAX = 40;

/** Remove anything that could steer a terminal. Newlines survive only when asked. */
export function stripTerminalControls(text: string, opts: { keepNewlines?: boolean } = {}): string {
  const out = text.replace(ESCAPES, "").replace(CONTROL, "");
  return opts.keepNewlines ? out.replace(/\r\n?/g, "\n") : out.replace(/[\r\n]/g, " ");
}

/** Trim, strip escapes/controls, collapse whitespace, cap at 40 characters (code points). */
export function cleanDisplayName(name: string): string {
  const cleaned = stripTerminalControls(name).replace(/\s+/g, " ").trim();
  return Array.from(cleaned).slice(0, DISPLAY_NAME_MAX).join("");
}

