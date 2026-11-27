import { test, expect } from "bun:test";
import { openDatabase, closeDatabase } from "./database";
import * as q from "./queries";

// The worker logs "Pruned N old items": N is posts removed, not every row that
// went with them (each reader's read state, and so on).
test("pruneOldItems returns the number of posts it removed", () => {
  const db = openDatabase(":memory:");
  for (const u of ["a", "b", "c"]) q.ensureUser(db, u);
  const f = q.addFeed(db, "a", "https://x.example/feed", "X", null);
  for (const u of ["b", "c"]) q.addFeed(db, u, "https://x.example/feed", "X", null);
  const old = (i: number) => ({ guid: `o${i}`, title: `Old ${i}`, link: `https://x.example/${i}`, content: "", summary: "", pubDate: "2020-01-01T00:00:00.000Z", author: null, imageUrl: null });
  q.upsertFeedItems(db, f, [old(1), old(2)] as any);
  for (const row of db.query("SELECT id FROM feed_items").all() as { id: number }[]) for (const u of ["a", "b", "c"]) q.setRead(db, u, row.id, true);
  expect(q.pruneOldItems(db)).toBe(2);
  expect((db.query("SELECT COUNT(*) c FROM feed_items").get() as { c: number }).c).toBe(0);
  closeDatabase(db);
});
