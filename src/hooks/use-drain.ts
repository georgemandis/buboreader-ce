import { useEffect, useRef, useState } from "react";
import type { EventEmitter } from "events";
import { readDrainFile, countdownLabel, type DrainRequest } from "../drain";

interface DrainOptions {
  /** The data directory holding drain.json (the database's directory). Null in a session host, where drains arrive as events and the file is never read. */
  dir: string | null;
  /** A drain already under way when this session mounted (session hosts). */
  initial?: DrainRequest | null;
  /** Called when the server asks this session to leave because it sat idle ("idle" on `signals`). */
  onIdle?: () => void;
  /** Where SIGUSR1/SIGUSR2 arrive; `process` outside tests. */
  signals?: EventEmitter;
  /** Called once per drain when the deadline passes. */
  onDeadline: (version: string) => void;
  now?: () => Date;
}

// The drain countdown. In the single-process TUI, SIGUSR1 reads drain.json and
// starts (or restarts) the clock and SIGUSR2 cancels it. In a session host the
// same emitter carries "drain" (with the request), "undrain" and "idle"
// instead. Returns the header label while draining.
export function useDrain({ dir, signals = process, onDeadline, onIdle, initial = null, now = () => new Date() }: DrainOptions): string | null {
  const [req, setReq] = useState<DrainRequest | null>(initial);
  const latestIdle = useRef(onIdle);
  latestIdle.current = onIdle;
  const [, setTick] = useState(0);
  const fired = useRef(false);
  const latest = useRef(onDeadline);
  latest.current = onDeadline;

  useEffect(() => {
    const begin = (r: DrainRequest) => { fired.current = false; setReq(r); };
    const start = () => { if (dir === null) return; const r = readDrainFile(dir); if (r) begin(r); };
    const cancel = () => { fired.current = false; setReq(null); };
    const idle = () => latestIdle.current?.();
    signals.on("SIGUSR1", start);
    signals.on("SIGUSR2", cancel);
    signals.on("drain", begin);
    signals.on("undrain", cancel);
    signals.on("idle", idle);
    start();   // a drain that began before this session mounted (the server deletes the file at startup and on undrain)
    return () => { signals.off("SIGUSR1", start); signals.off("SIGUSR2", cancel); signals.off("drain", begin); signals.off("undrain", cancel); signals.off("idle", idle); };
  }, [dir, signals]);

  useEffect(() => {
    if (!req) return;
    const check = () => {
      setTick(t => t + 1);
      if (!fired.current && req.deadline.getTime() <= now().getTime()) { fired.current = true; latest.current(req.version); }
    };
    check();
    const timer = setInterval(check, 1000);
    return () => clearInterval(timer);
  }, [req]);

  return req ? countdownLabel(req.version, req.deadline, now()) : null;
}
