// A drain: the server is about to restart for a deploy. The Go server writes
// `<data dir>/drain.json` and sends SIGUSR1; the TUI counts down in the header,
// saves the reader's place at the deadline, leaves the alternate screen and
// prints two lines. SIGUSR2 cancels. See docs/superpowers/specs/2026-11-22-ops-batch-design.md.
import { readFileSync } from "fs";
import { join } from "path";
import { SERVICE, remoteCommand } from "./edition/identity";

export interface DrainRequest { version: string; deadline: Date }

/** The server's request, or null when there is none or it cannot be read. */
export function readDrainFile(dir: string): DrainRequest | null {
  try {
    const raw = JSON.parse(readFileSync(join(dir, "drain.json"), "utf8")) as { version?: unknown; deadline?: unknown };
    const deadline = new Date(String(raw.deadline));
    if (Number.isNaN(deadline.getTime())) return null;
    return { version: typeof raw.version === "string" ? raw.version : "", deadline };
  } catch {
    return null;
  }
}

/** The header slot: "Updating to 0.17.0 in 0:42" (or "Updating in 0:42" with no version), never below 0:00. */
export function countdownLabel(version: string, deadline: Date, now: Date): string {
  const left = Math.max(0, Math.ceil((deadline.getTime() - now.getTime()) / 1000));
  const m = Math.floor(left / 60), s = left % 60;
  return `${version ? `Updating to ${version}` : "Updating"} in ${m}:${String(s).padStart(2, "0")}`;
}

/** What the reader sees in a clean terminal after the session ends. */
export function exitLines(version: string): string[] {
  return [
    version ? `Bubo is updating to ${version}. Your place is saved.` : "Bubo is updating. Your place is saved.",
    `Reconnect in about a minute: ${remoteCommand()}`,
  ];
}

/** Home's notice line on the first session after an update. */
export function updateNotice(version: string, resumed: boolean): string {
  return `Bubo updated to ${version} while you were away.${resumed ? " Enter picks up where you left off." : ""} What's new is in Settings.`;
}

/** Home's one notice line: a new key on the account outranks an update. */
export function startupNotice(newKey: string | null, updateLine: string | null): string | undefined {
  return newKey ?? updateLine ?? undefined;
}

/** What a reader sees when the server lets an idle session go (session hosts only). */
export function idleLine(minutes: number): string {
  return `Bubo closed this session after ${minutes} minute${minutes === 1 ? "" : "s"} idle. Your place is saved. Reconnect any time.`;
}
export const KICK_DEFAULT = `${SERVICE.anOperator} closed it`;
export const kickLine = (message?: string | null): string => `Bubo ended this session: ${(message ?? "").trim() || KICK_DEFAULT}.`;
export const RESTART_LINE = "Bubo is restarting. Reconnect in a moment.";
