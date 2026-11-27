import { Database } from "bun:sqlite";
import { randomBytes } from "crypto";

// Stars brought over from another reader, from feeds this reader does not
// follow, are kept in one place of their own: a feed per reader at an
// internal `bubo:` address. It is never fetched, never offered to anyone
// else (an OPML export leaves it out), and removing it removes those stars.

export const IMPORTED_STARS = "Imported stars";
const PREFIX = "bubo:imported-stars/";

/** An address Bubo keeps for itself: never fetched, never exported. */
export const isLocalFeed = (url: string): boolean => url.startsWith("bubo:");

/** This reader's Imported stars feed, made the first time it is needed. Returns its feed id. */
export function importedStarsFeed(db: Database, userId: string): number {
  return db.transaction((): number => {
    const found = db.query(`SELECT f.id FROM feeds f JOIN subscriptions s ON s.feed_id = f.id AND s.user_id = ? WHERE f.url LIKE '${PREFIX}%'`).get(userId) as { id: number } | null;
    if (found) return found.id;
    const url = PREFIX + randomBytes(9).toString("base64url");
    db.run("INSERT INTO feeds (url, title, site_url, host) VALUES (?, ?, NULL, '')", [url, IMPORTED_STARS]);
    const id = (db.query("SELECT id FROM feeds WHERE url = ?").get(url) as { id: number }).id;
    db.run("INSERT INTO subscriptions (user_id, feed_id, category) VALUES (?, ?, 'imported')", [userId, id]);
    return id;
  }).immediate();
}
