// Switches for running inside a session host, where many readers share one
// process. The single-process TUI and every test run with the defaults; the
// host calls enterHostMode() once at start. Kept in one place so "what is
// different in a host" has one answer.

export const runtime = {
  hostMode: false,
  /** Entries in the shared render caches (post markdown, rendered markdown, HTML→markdown). */
  cacheSize: 50,
  /** Posts an operators-only search may consider. */
  searchLimit: 20000,
  /** SQLite's wait for a lock, in milliseconds. It blocks the whole process while it waits. */
  busyTimeoutMs: 5000,
  /** The pause between retries of a write that met a lock. */
  busyWait: (ms: number): void => { Bun.sleepSync(ms); },
};

const defaults = { ...runtime };

export function enterHostMode(): void {
  runtime.hostMode = true;
  runtime.cacheSize = 400;
  runtime.searchLimit = 5000;
  runtime.busyTimeoutMs = 250;
  runtime.busyWait = () => {};   // one reader's wait would be everyone's
}

/** Tests only. */
export function resetRuntime(): void { Object.assign(runtime, defaults); }
