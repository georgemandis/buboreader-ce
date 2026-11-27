import { VERSION } from "../version";

// Who this server is, in the few places shared code has to say so.
//
// BUBO_CONNECT is how a reader reaches this server from their own terminal,
// for example `ssh -p 2222 bubo.example.com`. It shows in the help, the agent
// guide and the line printed when the server restarts. The default assumes an
// SSH alias called `bubo` (see the README).
const CONNECT = (process.env.BUBO_CONNECT ?? "").trim() || "ssh bubo";
const HOME = "https://github.com/georgemandis/buboreader-ce";

export const SERVICE = {
  /** Where a person can read about it. */
  home: HOME,
  /** The base for a relative link in a post that has no address of its own. */
  fallbackBase: "https://example.invalid/",
  /** User-Agent for feed fetches. */
  feedAgent: `BuboReaderCE/${VERSION} (+${HOME})`,
  /** User-Agent for everything else fetched on a reader's behalf (images, OPML). */
  fetchAgent: `bubo-reader-ce/${VERSION} (+${HOME})`,
  /** The person who runs this server, as named to a reader. */
  operator: "whoever runs this server",
  anOperator: "the server",
  /** How a fetch that person asked for is recorded in the fetch history. */
  operatorSource: "operator",
} as const;

/** How a reader runs a command from their own terminal. With no command, how they connect. */
export function remoteCommand(command = ""): string {
  return command ? `${CONNECT} ${command}` : CONNECT;
}
