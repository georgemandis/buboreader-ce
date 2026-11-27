// How the full-screen reader is drawn, in a single process per session (each
// edition's tui.tsx; the session hosts pass their own). `interactive` is said
// outright: left to itself, Ink treats any environment with a CI-style variable
// as not interactive and draws nothing until the reader quits, and the SSH
// server passes the reader its own environment.
export function renderOptions(stdout: { isTTY?: boolean }) {
  return { alternateScreen: true, incrementalRendering: true, interactive: stdout.isTTY === true };
}
