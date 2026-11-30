import { Database } from "bun:sqlite";
import { planSummary } from "../edition/limits";
import type { SessionContext } from "../edition/context";
import { SERVICE, remoteCommand } from "../edition/identity";
import * as q from "../db/queries";

// `${REMOTE} agents`: the service describing itself to a program
// that is about to use it. Everything an agent needs is here, in the channel
// it will then use: what Bubo is, each command and what it prints, how to
// work through unread posts, and the limits of the account that asked.
//
// agent.test.ts runs every command named in this text against the real
// command line, so the guide cannot name something the server refuses.

export function agentGuide(db: Database, userId: string, ctx: SessionContext): string {
  const s = q.getUserStats(db, userId);
  const { plan, limits } = planSummary(db, userId, ctx);
  const REMOTE = remoteCommand();
  return `# Bubo Reader for agents

Bubo Reader is an RSS, Atom and JSON Feed reader used over SSH. The SSH key
you connect with is the account: there is no login, token or session to
manage. Feeds are fetched on the server on a schedule; you read what it has.

Every action is one command: \`${REMOTE} <command>\`. Output is plain
text on stdout. Commands marked [json] also accept \`--json\` and then print
one JSON document instead. A refusal or an error goes to stderr with a
non-zero exit status. Words a command does not take (an unknown flag, a
missing argument) are refused the same way, with the command's usage line;
so is an unknown command.
Success is exit status 0. A flag value with a space reaches the server as
separate words: quote it twice (--feed '"Daring Fireball"') or give the
feed's address.

## Reading

  ${REMOTE} posts [--all | --starred] [--feed <address or name>] [--limit N]   [json]
      Unread posts, newest first (20 unless --limit, at most 200). Each has
      an id in [brackets], eight characters such as k3fmx2ab: that id is
      what read, mark and star take. Ids are opaque and belong to this
      account; do not parse them, sort by them or share them between accounts.
      JSON: { total, shown, posts: [{ id, title, feed, category, published, link, read, starred }] }

  ${REMOTE} read <id> [--mark]   [json]
      One post as Markdown: a title line, a byline, then the text. It does
      NOT mark the post read unless you pass --mark.
      JSON: the fields above plus { author, markdown }

  ${REMOTE} mark <id> [<id> …] [--unread]
  ${REMOTE} star <id> [<id> …] [--off]
      Change read or starred state for one or many posts.

  ${REMOTE} search <query>   [json]
      Search your posts. Terms combine with AND. Operators: feed:<name>
      title:<word> category:<name> is:unread is:read is:starred, and a
      leading - excludes (for example: feed:kottke -apple is:unread).
      JSON: { results: [{ id, title, feed, published, link, read, starred }] }

  ${REMOTE} stats   [json]
      Counts: feeds, posts, unread, starred.

## Feeds

  ${REMOTE} list   [json]
      Your subscriptions by category. JSON: { feeds: [{ title, url, category, state, paused }] }
      state is live, stalled or disabled (a feed that keeps failing).

  ${REMOTE} add <url>
      Subscribe. A site address works too: Bubo looks for its feed.

  ${REMOTE} remove <url>
      Unsubscribe.

  ${REMOTE} update
      Fetch every feed now, instead of waiting for the schedule.

  ${REMOTE} import < subscriptions.opml
  ${REMOTE} import <url-of-an-opml-file>
      Bring in many feeds at once; they are fetched as part of the import.

  ${REMOTE} export
      Your subscriptions as OPML on stdout.

## Digests

  ${REMOTE} html --today
  ${REMOTE} epub --today
      Today's posts as one HTML page or an EPUB, on stdout. Also --since
      <date>, --feed <address or name>, --starred. --feed takes part of a
      feed's title, or the feed's full address for an exact match.
      To send an EPUB to a Crosspoint e-reader, pipe it to \`bubo crosspoint\`
      on your own machine.

## A way to work

  1. \`posts --json\` to see what is unread.
  2. \`read <id> --json\` for each post you want; the markdown field is the text.
  3. \`mark <id> <id> …\` for what you have dealt with, so the list shrinks.
  4. \`star <id>\` to keep something for the person whose account this is.

Reading and marking are separate on purpose: you can summarize someone's
unread posts without clearing their list. Only mark what they asked you to.

## Limits and manners

  - Feeds refresh on the server's schedule. Running \`posts\` in a tight loop
    finds nothing new; a few times an hour is plenty.
  - Each command is a short-lived connection. A handful at once is fine; if
    the service is busy it says so in one line and you should wait and retry.
  - A post id is only valid for the account that listed it. Anything else,
    including an id another account was given, is answered
    "No post <id> in your feeds."
  - Feed addresses with a username and password in them are refused.

## Your account

  Plan: ${plan}. Right now: ${s.feedCount} feeds, ${s.unreadCount} unread, ${s.starredCount} starred.
${limits.map(l => `  ${l}`).join("\n")}

More for people: \`${REMOTE} whatsnew\` lists recent changes, and
${SERVICE.home} describes the service.
`;
}
