// Seeds a fresh database for one Bombadil run (bombadil/start.sh): one account
// and a feed with a few posts, written straight to the database because the
// app will not fetch from a local address. Usage: bun bombadil/seed.ts <db>
import { openDatabase } from "../src/db/database";
import { ensureUser, addFeed, upsertFeedItems } from "../src/db/queries";

const db = openDatabase(process.argv[2]!);
ensureUser(db, "local");
const day = (n: number) => new Date(Date.now() - n * 86_400_000).toUTCString();
const feeds: [string, string, [string, string][]][] = [
  ["Fixture Feed 🦉", "news", [
    ["First post with an emoji 🎑", "<p>Hello <b>world</b>. 漢字 and שלום.</p><ul><li>one</li><li>two</li></ul>"],
    ["A long title that goes on and on and on, far wider than any terminal would ever be, to see how it is cut", "<p>Second.</p><pre>code   block</pre><blockquote>quoted</blockquote>"],
    ["Third", "Plain text body."],
  ]],
  ["Another feed", "uncategorized", [
    ["Café crème e\u0301 and 漢字 🎑", "<h2>Heading</h2><p>Body with a <a href=\"https://example.com\">link</a>.</p>"],
    ["Empty", ""],
  ]],
];
feeds.forEach(([title, category, posts], f) => {
  const id = addFeed(db, "local", `https://fixture${f}.invalid/feed.xml`, title, `https://fixture${f}.invalid/`, category);
  upsertFeedItems(db, id, posts.map(([t, html], i) => ({
    guid: `${f}-${i}`, title: t, link: `https://fixture${f}.invalid/${i}`, content: html, summary: html.replace(/<[^>]+>/g, ""),
    pubDate: day(i + f), author: "Fixture", imageUrl: null,
  })));
});
db.close();
