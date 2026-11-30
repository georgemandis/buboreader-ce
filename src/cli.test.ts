import { describe, it, expect, beforeEach, afterEach, spyOn } from "bun:test";
import { runCli, splitGlobalFlags, crosspointFileArg } from "./cli";
import { openDatabase, closeDatabase } from "./db/database";
import { Database } from "bun:sqlite";
import { unlinkSync } from "fs";
import { unzipSync, strFromU8 } from "fflate";
import { ensureUser } from "./db/queries";
import * as q from "./db/queries";
import { generateOpml } from "./feeds/opml";
import { LOCAL_CONTEXT, onOwnMachine, startedBySshServer } from "./edition/context";
import { crosspointFileElsewhere } from "./commands/handlers/exports";
import { remoteCommand } from "./edition/identity";

const TEST_DB = "/tmp/bubo-cli-test.db";

describe("splitGlobalFlags", () => {

  it("parses --name=value form for leading globals", () => {
    const result = splitGlobalFlags(["--db=/x", "--user-id=u", "epub", "--today"]);
    expect(result.db).toBe("/x");
    expect(result.userId).toBe("u");
    expect(result.positionals).toEqual(["epub", "--today"]);
  });
  it("parses --name value (space) form", () => {
    const result = splitGlobalFlags(["--db", "/x", "list"]);
    expect(result.db).toBe("/x");
    expect(result.userId).toBeUndefined();
    expect(result.positionals).toEqual(["list"]);
  });
  it("passes through untouched when no globals present", () => {
    const result = splitGlobalFlags(["epub", "--since", "2026-07-01"]);
    expect(result.db).toBeUndefined();
    expect(result.userId).toBeUndefined();
    expect(result.positionals).toEqual(["epub", "--since", "2026-07-01"]);
  });
  it("leaves a single subcommand untouched", () => {
    const result = splitGlobalFlags(["export"]);
    expect(result.db).toBeUndefined();
    expect(result.userId).toBeUndefined();
    expect(result.positionals).toEqual(["export"]);
  });
  it("does not treat subcommand flags after the subcommand as global", () => {
    const result = splitGlobalFlags(["add", "url", "--category", "x"]);
    expect(result.db).toBeUndefined();
    expect(result.userId).toBeUndefined();
    expect(result.positionals).toEqual(["add", "url", "--category", "x"]);
  });
});

describe("cli", () => {
  let db: Database;

  beforeEach(() => {
    db = openDatabase(TEST_DB);
  });

  afterEach(() => {
    closeDatabase(db);
    try { unlinkSync(TEST_DB); } catch {}
    try { unlinkSync(TEST_DB + "-wal"); } catch {}
    try { unlinkSync(TEST_DB + "-shm"); } catch {}
  });

  it("lists feeds (empty)", async () => {
    const output = await runCli(db, "local", ["list"]);
    expect(output).toContain("No feeds");
  });
  it("exports empty OPML", async () => {
    const output = await runCli(db, "local", ["export"]);
    expect(output).toContain("<opml");
  });
  it("shows stats", async () => {
    const output = await runCli(db, "local", ["stats"]);
    expect(output).toContain("Feeds: 0");
  });
  it("shows error for unknown command", async () => {
    const output = await runCli(db, "local", ["nonsense"]) as { denied: string };
    expect(output.denied).toStartWith("Unknown command: nonsense\nAvailable: add, remove, list");
  });
});

describe("epub command", () => {
  let db: Database;

  beforeEach(() => {
    db = openDatabase(TEST_DB);
  });

  afterEach(() => {
    closeDatabase(db);
    try { unlinkSync(TEST_DB); } catch {}
    try { unlinkSync(TEST_DB + "-wal"); } catch {}
    try { unlinkSync(TEST_DB + "-shm"); } catch {}
  });

  it("builds an epub from selected posts", async () => {
    ensureUser(db, "local");
    db.run("INSERT INTO feeds (id, url, title) VALUES (9, 'https://e.com/rss', 'EFeed')");
    db.run("INSERT INTO subscriptions (user_id, feed_id) VALUES ('local', 9)");
    db.run(`INSERT INTO feed_items (feed_id, guid, title, link, content, summary, pub_date)
            VALUES (9, 'eg', 'Epub Post', 'https://e.com/1', '<p>body</p>', '', datetime('now'))`);
    const out = await runCli(db, "local", ["epub", "--today"]);
    expect(out).toBeInstanceOf(Uint8Array);
    const files = unzipSync(out as Uint8Array);
    expect(strFromU8(files["OEBPS/chapter-1.xhtml"])).toContain("Epub Post");
  });
  it("errors clearly when nothing matches", async () => {
    await expect(runCli(db, "local", ["epub", "--since", "2099-01-01"])).rejects.toThrow("No posts match");
  });
  it("rejects malformed flags", async () => {
    const usage = "Usage: epub [--today] [--since <YYYY-MM-DD>] [--feed <address or name>] [--starred] [--unread] [--post <id>]";
    expect(await runCli(db, "local", ["epub", "--since", "not-a-date"])).toEqual({ denied: `--since needs a date in YYYY-MM-DD form\n${usage}` });
    expect(await runCli(db, "local", ["epub", "--since"])).toEqual({ denied: `--since needs a value\n${usage}` });
    expect(await runCli(db, "local", ["epub", "--bogus"])).toEqual({ denied: `Unknown flag: --bogus\n${usage}` });
    expect(await runCli(db, "local", ["html", "--since=nope"])).toEqual({ denied: `--since needs a date in YYYY-MM-DD form\n${usage.replace("epub", "html")}` });
  });
});

describe("crosspoint command", () => {
  let db: Database;

  beforeEach(() => {
    db = openDatabase(TEST_DB);
  });

  afterEach(() => {
    closeDatabase(db);
    try { unlinkSync(TEST_DB); } catch {}
    try { unlinkSync(TEST_DB + "-wal"); } catch {}
    try { unlinkSync(TEST_DB + "-shm"); } catch {}
  });

  it("uploads a file to --host without discovery", async () => {
    const received: Uint8Array[] = [];
    const server = Bun.serve<{ expected: number }>({
      port: 0,
      fetch(req, srv) { if (srv.upgrade(req, { data: { expected: 0 } })) return; return new Response("", { status: 400 }); },
      websocket: {
        message(ws, msg) {
          if (typeof msg === "string") { ws.data.expected = parseInt(msg.split(":")[2], 10); ws.send("READY"); }
          else {
            received.push(new Uint8Array(msg as ArrayBuffer));
            if (received.reduce((s, c) => s + c.byteLength, 0) >= ws.data.expected) ws.send("DONE");
          }
        },
      },
    });

    const payload = new Uint8Array(100).fill(3);
    const out = await runCli(db, "local", ["crosspoint", "--host", `localhost:${server.port}`], undefined, payload);
    expect(out).toContain("Sent");
    expect(received.reduce((s, c) => s + c.byteLength, 0)).toBe(100);
    server.stop();
  });
  it("uploads a file to --host=<ip:port> (equals form) without discovery", async () => {
    const received: Uint8Array[] = [];
    const server = Bun.serve<{ expected: number }>({
      port: 0,
      fetch(req, srv) { if (srv.upgrade(req, { data: { expected: 0 } })) return; return new Response("", { status: 400 }); },
      websocket: {
        message(ws, msg) {
          if (typeof msg === "string") { ws.data.expected = parseInt(msg.split(":")[2], 10); ws.send("READY"); }
          else {
            received.push(new Uint8Array(msg as ArrayBuffer));
            if (received.reduce((s, c) => s + c.byteLength, 0) >= ws.data.expected) ws.send("DONE");
          }
        },
      },
    });

    const payload = new Uint8Array(100).fill(3);
    const out = await runCli(db, "local", ["crosspoint", `--host=localhost:${server.port}`], undefined, payload);
    expect(out).toContain("Sent");
    expect(received.reduce((s, c) => s + c.byteLength, 0)).toBe(100);
    server.stop();
  });
  const USAGE = `Usage: crosspoint [file] [--host <ip[:port]>]\n(or pipe an EPUB in: ${remoteCommand("epub --today")} | bubo crosspoint)`;
  it("refuses with its usage and the pipe hint when there is no file and no stdin", async () => {
    expect(await runCli(db, "local", ["crosspoint"])).toEqual({ denied: USAGE });
    expect(await runCli(db, "local", ["crosspoint", "--host", "1.2.3.4"])).toEqual({ denied: USAGE });
    expect(await runCli(db, "local", ["crosspoint", "--host=1.2.3.4:81"])).toEqual({ denied: USAGE });   // the address is not taken for a file
  });
  it("refuses --host with no address, and a flag it does not have", async () => {
    expect(await runCli(db, "local", ["crosspoint", "--host"])).toEqual({ denied: `--host needs a value\n${USAGE}` });
    expect(await runCli(db, "local", ["crosspoint", "--port", "81"])).toEqual({ denied: `Unknown flag: --port\n${USAGE}` });
  });
  it("takes the file wherever it sits among the flags, in either --host form", async () => {
    for (const words of [["/nope/x.epub"], ["--host", "1.2.3.4", "/nope/x.epub"], ["/nope/x.epub", "--host", "1.2.3.4"], ["--host=1.2.3.4:81", "/nope/x.epub"]]) {
      await expect(runCli(db, "local", ["crosspoint", ...words], undefined, undefined, onOwnMachine(LOCAL_CONTEXT)), words.join(" ")).rejects.toThrow("No such file: /nope/x.epub");
    }
  });
  it("on the reader's own machine, sends the file it names", async () => {
    let bytes = 0;
    const server = Bun.serve<{ expected: number }>({
      port: 0,
      fetch(req, srv) { if (srv.upgrade(req, { data: { expected: 0 } })) return; return new Response("", { status: 400 }); },
      websocket: {
        message(ws, msg) {
          if (typeof msg === "string") { ws.data.expected = parseInt(msg.split(":")[2], 10); ws.send("READY"); }
          else { bytes += (msg as ArrayBuffer).byteLength; if (bytes >= ws.data.expected) ws.send("DONE"); }
        },
      },
    });
    const file = "/tmp/bubo-cli-test-book.epub";
    await Bun.write(file, new Uint8Array(64).fill(7));
    try {
      const out = await runCli(db, "local", ["crosspoint", file, "--host", `localhost:${server.port}`], undefined, undefined, onOwnMachine(LOCAL_CONTEXT));
      expect(out).toBe(`Sent bubo-cli-test-book.epub to Crosspoint at localhost:${server.port}`);
      expect(bytes).toBe(64);
    } finally { server.stop(); unlinkSync(file); }
  });
  it("over SSH, a file it names is refused and never opened: the path would be the server's", async () => {
    const file = "/tmp/bubo-cli-test-book.epub";
    await Bun.write(file, new Uint8Array(64).fill(7));
    const opened = spyOn(Bun, "file");
    try {
      for (const words of [[file], [file, "--host", "127.0.0.1:9"], [`--host=127.0.0.1:9`, file]]) {
        expect(await runCli(db, "local", ["crosspoint", ...words], undefined, new Uint8Array(8))).toEqual({ denied: crosspointFileElsewhere() });
      }
      expect(opened).not.toHaveBeenCalled();
    } finally { opened.mockRestore(); unlinkSync(file); }
  });
  it("a command is taken as typed on this machine only when the SSH server's flags are absent", () => {
    expect(startedBySshServer({})).toBe(false);
    expect(startedBySshServer({ userId: "SHA256:abc" })).toBe(true);
    expect(startedBySshServer(splitGlobalFlags(["--user-id=u", "--db=/x", "--", "crosspoint", "a.epub"]))).toBe(true);
    expect(startedBySshServer(splitGlobalFlags(["crosspoint", "a.epub"]))).toBe(false);
  });
});

describe("crosspointFileArg", () => {

  it("returns the file when given alone", () => {
    expect(crosspointFileArg(["file.epub"])).toBe("file.epub");
  });
  it("returns undefined when --host's IP value is the only positional", () => {
    expect(crosspointFileArg(["--host", "1.2.3.4"])).toBeUndefined();
  });
  it("returns the file when both --host and a file are given", () => {
    expect(crosspointFileArg(["--host", "1.2.3.4", "file.epub"])).toBe("file.epub");
  });
  it("returns undefined for --host=value form (not split, filtered as a flag)", () => {
    expect(crosspointFileArg(["--host=1.2.3.4"])).toBeUndefined();
  });
  it("returns the file when both --host=value and a file are given", () => {
    expect(crosspointFileArg(["--host=1.2.3.4", "file.epub"])).toBe("file.epub");
  });
  it("returns undefined for empty args", () => {
    expect(crosspointFileArg([])).toBeUndefined();
  });
});

describe("words a command does not take", () => {
  let db: Database;
  beforeEach(() => { db = openDatabase(":memory:"); });
  afterEach(() => closeDatabase(db));

  it("add and remove with no address refuse with their usage", async () => {
    expect(await runCli(db, "u", ["add"])).toEqual({ denied: "Usage: add <url> [--category <name>]" });
    expect(await runCli(db, "u", ["add", "https://a.example/rss", "--category"])).toEqual({ denied: "--category needs a value\nUsage: add <url> [--category <name>]" });
    expect(await runCli(db, "u", ["remove"])).toEqual({ denied: "Usage: remove <url>" });
    expect(await runCli(db, "u", ["remove", "https://a.example/rss", "https://b.example/rss"])).toEqual({ denied: "Unexpected: https://b.example/rss\nUsage: remove <url>" });
  });
  it("update and import refuse words they do not take", async () => {
    expect(await runCli(db, "u", ["update", "now"])).toEqual({ denied: "Unexpected: now\nUsage: update" });
    expect(await runCli(db, "u", ["import", "--bogus"])).toEqual({ denied: "Unknown flag: --bogus\nUsage: import [url]" });
  });
  it("an unknown command is a refusal", async () => {
    expect(await runCli(db, "u", ["nonsense"])).toMatchObject({ denied: expect.stringMatching(/^Unknown command: nonsense\nAvailable: /) });
  });
});

// `import` fetches what it adds; these tests are about counting, so every feed answers at once with one post and no network is touched.
const oneFeed = async (url: string) => ({ feed: { title: "t", siteUrl: null, items: [{ guid: url, title: "p", link: url, content: "", summary: "", pubDate: new Date().toISOString(), author: "", imageUrl: null }] }, etag: null, lastModified: null, redirectedUrl: null, notModified: false, error: null, status: 200, retryAfterSeconds: null }) as any;
const NO_NET = { ...LOCAL_CONTEXT, feedFetcher: oneFeed };

describe("feed cap", () => {
  let db: Database;
  beforeEach(() => { db = openDatabase(":memory:"); ensureUser(db, "u"); });
  afterEach(() => closeDatabase(db));
  const fill = (n: number) => { for (let i = 0; i < n; i++) q.addFeed(db, "u", `https://f${i}.example/rss`, `F${i}`, null); };
  const opmlWith = (urls: string[]) => generateOpml(urls.map((url, i) => ({ url, title: `X${i}`, siteUrl: null, category: "uncategorized" })));

  // Password-protected feeds: refused on every way in, the import carries on without them, and the password is never printed.
  it("add refuses a URL that carries credentials, before fetching anything", async () => {
    for (const url of ["https://alice:s3cret@example.com/feed", "alice:s3cret@example.com/feed"]) {
      const out = await runCli(db, "u", ["add", url]);
      expect(out).toContain("Bubo doesn't support password-protected feeds yet.");
      expect(out).toContain("***@example.com/feed"); expect(out).not.toContain("s3cret");
    }
    expect(db.query("SELECT COUNT(*) c FROM feeds").get()).toEqual({ c: 0 });
  });
  it("add says so when the feed itself asks for a password", async () => {
    const server = Bun.serve({ port: 0, fetch: () => new Response("no", { status: 401, headers: { "WWW-Authenticate": 'Basic realm="x"' } }) });
    try {
      const out = await runCli(db, "u", ["add", `http://localhost:${server.port}/feed`]);
      expect(out).toBe("This feed asks for a password. Bubo doesn't support password-protected feeds yet.");
      expect(db.query("SELECT COUNT(*) c FROM feeds").get()).toEqual({ c: 0 });
    } finally { server.stop(true); }
  });
  it("import brings in what it can and lists what it could not, with the reason and no passwords", async () => {
    const out = await runCli(db, "u", ["import"], opmlWith(["https://ok1.example/rss", "https://alice:s3cret@private.example/feed", "https://ok2.example/rss", "https://bob@other.example/rss"]), undefined, NO_NET);
    expect(out).toBe([
      "Imported 2 feeds. Fetched 2: 2 new posts.",
      "Not imported (2): Bubo doesn't support password-protected feeds yet.",
      "  https://***@private.example/feed",
      "  https://***@other.example/rss",
    ].join("\n"));
    expect((db.query("SELECT url FROM feeds ORDER BY url").all() as { url: string }[]).map(r => r.url)).toEqual(["https://ok1.example/rss", "https://ok2.example/rss"]);
  });
  it("the store itself refuses such a URL, whoever asks", () => {
    expect(() => q.addFeed(db, "u", "https://alice:s3cret@example.com/feed", "t", null)).toThrow("Bubo doesn't support password-protected feeds yet.");
    try { q.addFeed(db, "u", "https://alice:s3cret@example.com/feed", "t", null); } catch (e) { expect(String(e)).not.toContain("s3cret"); }
  });
});

describe("tier gates", () => {
  let db: Database;
  const today = new Date().toISOString();
  beforeEach(() => {
    db = openDatabase(":memory:"); ensureUser(db, "u");
    const f = q.addFeed(db, "u", "https://a.example/rss", "A", null);
    q.upsertFeedItems(db, f, [
      { guid: "t", title: "Needle in title", link: "https://x/t", content: "<p>plain</p>", summary: "", pubDate: today, author: "" },
      { guid: "b", title: "Body only", link: "https://x/b", content: "<p>a needle hides here</p>", summary: "", pubDate: today, author: "" },
      { guid: "c", title: "Alpha post", link: "https://x/c", content: "<p>alpha</p>", summary: "", pubDate: today, author: "" },
    ] as any);
  });
  afterEach(() => closeDatabase(db));

  it("html export renders every selected post into one document", async () => {
    const out = await runCli(db, "u", ["html", "--today"]) as string;
    expect(out).toContain("<!doctype html>"); expect(out).toContain("<article"); expect(out).toContain("Alpha post"); expect(out).toContain("Body only");
  });
});
