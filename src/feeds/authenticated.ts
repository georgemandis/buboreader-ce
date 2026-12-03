// Feeds behind a password.
//
// Bubo fetches each feed once and shares what it finds with everyone who
// subscribes to that URL, so it has nowhere safe to keep one person's
// credentials: the URL is the shared key, it is stored in plain text, and it
// shows up in admin output, the fetch report and logs. Until feeds can be
// private to a subscriber, a URL that carries credentials is refused wherever
// a feed can be added, and the credentials are never repeated back.
//
// This is about `user:password@host`. A secret in the path or the query
// (`?token=…`) cannot be told from an ordinary URL and is not refused here.

export const AUTH_UNSUPPORTED = "Bubo doesn't support password-protected feeds yet.";
/** For a feed that answers 401: it wants credentials Bubo has no way to hold. */
export const NEEDS_PASSWORD = `This feed asks for a password. ${AUTH_UNSUPPORTED}`;

// The authority part of a URL (between the scheme, if any, and the first / ? or #), when it contains an @.
const USERINFO = /^(\s*[a-z][a-z0-9+.-]*:\/\/)?([^/?#\s]*)@([^/?#\s]*)/i;

/** True when the URL carries a username, a password or both. Works on what someone typed, with or without a scheme. */
export function hasCredentials(url: string): boolean {
  return USERINFO.test(url ?? "");
}

/** The URL with any credentials replaced by ***: safe to show, log or summarize. */
export function maskCredentials(url: string): string {
  return (url ?? "").replace(USERINFO, (_all, scheme: string | undefined, _userinfo: string, host: string) => `${scheme ?? ""}***@${host}`);
}

/** The refusal for one URL, naming it without its credentials. */
export function authRefusal(url: string): string {
  return `${maskCredentials(url)}: ${AUTH_UNSUPPORTED}`;
}

/** Thrown by the store when asked to keep such a URL, whoever asks. */
export class AuthenticatedFeedError extends Error {
  readonly readerMistake = true;   // words for the reader, not a fault (command-exit.ts)
  constructor(url: string) { super(authRefusal(url)); this.name = "AuthenticatedFeedError"; }
}
