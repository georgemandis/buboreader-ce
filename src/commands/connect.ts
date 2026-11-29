// The connect line a reader types (`ssh -p 2222 bubo.example.com`), read the
// way ssh reads its own arguments, so a completion script can recognize it.

export interface Connect { hosts: string[]; port?: string }

/** The ssh options that take an argument (`-p 2222`, or run together: `-p2222`). */
export const SSH_OPTIONS_WITH_ARGUMENT = "BbcDEeFIiJLlmOopQRSWw";

/** From a connect line such as "ssh -p 2222 bubo.example.com" or "ssh bubo": the host (without any user@), the port if -p is given. */
export function parseConnect(line: string): Connect {
  const words = line.trim().split(/\s+/);
  let i = words[0] === "ssh" ? 1 : 0;
  let port: string | undefined;
  for (; i < words.length; i++) {
    const w = words[i]!;
    if (w === "--") { i++; break; }
    if (!w.startsWith("-") || w.length < 2) break;
    for (let j = 1; j < w.length; j++) {
      if (!SSH_OPTIONS_WITH_ARGUMENT.includes(w[j]!)) continue;
      const value = j + 1 < w.length ? w.slice(j + 1) : words[++i] ?? "";
      if (w[j] === "p") port = value;
      break;
    }
  }
  const host = (words[i] ?? "").replace(/^.*@/, "");
  return port === undefined ? { hosts: [host] } : { hosts: [host], port };
}
