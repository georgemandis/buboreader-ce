import { basename } from "path";
import * as q from "../../db/queries";
import { buildEpub } from "../../epub/build";
import { buildHtml } from "../../epub/html";
import { discoverDevice, uploadEpub } from "../../crosspoint/client";
import { decodePostId } from "../../agent/ids";
import { notInYourFeeds } from "../../agent/commands";
import { limitsFor, fromHere, LIMIT_MESSAGES } from "../../edition/limits";
import { remoteCommand } from "../../edition/identity";
import type { CliOutput, Denied } from "../../edition/commands";
import type { Invocation } from "../registry";
import { usageRefusal } from "../parse";

// epub, html and crosspoint: the reader's posts as a file, and that file sent to an e-reader.

/** The posts epub and html take, from their flags. A value that does not fit is a usage refusal. */
function selection({ db, userId, flags, path, command }: Invocation): q.ExportOpts | Denied {
  const since = flags["--since"] as string | undefined;
  if (since !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(since)) return usageRefusal(path, command, "--since needs a date in YYYY-MM-DD form");
  let post: number | undefined;
  const token = flags["--post"] as string | undefined;
  if (token !== undefined) {
    const id = decodePostId(db, userId, token);
    if (id === null) return usageRefusal(path, command, "--post needs a post id from posts or search");
    if (!q.getUserPost(db, userId, id)) return notInYourFeeds(token);
    post = id;
  }
  return { today: !!flags["--today"], since, feed: flags["--feed"] as string | undefined, starred: !!flags["--starred"], unread: !!flags["--unread"], post };
}

export async function runEpub(inv: Invocation): Promise<CliOutput> {
  if (!limitsFor(inv.db, inv.userId, inv.ctx).exports) return { denied: LIMIT_MESSAGES.exports };
  const opts = selection(inv);
  if ("denied" in opts) return opts;

  if (process.stdout.isTTY === true) {
    throw new Error("Refusing to write a binary EPUB to your terminal. Redirect it: bubo epub > digest.epub");
  }

  const posts = q.getPostsForExport(inv.db, inv.userId, opts);
  if (posts.length === 0) {
    throw new Error("No posts match the selection.");
  }

  const date = new Date().toISOString().slice(0, 10);
  const title = opts.post !== undefined && posts.length === 1
    ? posts[0].title || "(untitled)"
    : `Bubo Digest — ${date}`;

  process.stderr.write(`Building EPUB from ${posts.length} post${posts.length === 1 ? "" : "s"}...\n`);
  return await buildEpub(posts, { title });
}

// Same selection flags as epub; one self-contained HTML file on stdout.
export function runHtml(inv: Invocation): CliOutput {
  if (!limitsFor(inv.db, inv.userId, inv.ctx).exports) return { denied: LIMIT_MESSAGES.exports };
  const opts = selection(inv);
  if ("denied" in opts) return opts;
  const posts = q.getPostsForExport(inv.db, inv.userId, opts);
  if (posts.length === 0) throw new Error("No posts match the selection.");
  const date = new Date().toISOString().slice(0, 10);
  const title = opts.post !== undefined && posts.length === 1 ? posts[0].title || "(untitled)" : `Bubo Digest — ${date}`;
  return buildHtml(posts, { title });
}

/** Where crosspoint runs when this session cannot send to a device: on the reader's own machine. */
export const crosspointElsewhere = () => `crosspoint runs on your own machine, on the same network as the device: ${remoteCommand("epub --today")} | bubo crosspoint`;
/** A file named over SSH: the path would be on the server, so the EPUB comes on stdin instead. */
export const crosspointFileElsewhere = () => `Over SSH, crosspoint takes the EPUB on stdin: cat book.epub | ${remoteCommand("crosspoint")}\nOr run bubo crosspoint book.epub on your own machine.`;

export async function runCrosspoint({ db, userId, ctx, args, flags, path, command, stdinBytes }: Invocation): Promise<CliOutput> {
  if (!limitsFor(db, userId, ctx).exports) return { denied: LIMIT_MESSAGES.exports };
  const here = fromHere(ctx);
  if (!here.sendsToDevices) return { denied: crosspointElsewhere() };
  if (args[0] && !here.readsFiles) return { denied: crosspointFileElsewhere() };
  let host: string | undefined;
  let port = 81;
  const val = flags["--host"] as string | undefined;
  if (val !== undefined) {
    const [h, p] = val.split(":");
    host = h;
    if (p) port = parseInt(p, 10);
  }

  const file = args[0];
  let data: Uint8Array;
  let filename: string;
  if (file) {
    const f = Bun.file(file);
    if (!(await f.exists())) throw new Error(`No such file: ${file}`);
    data = new Uint8Array(await f.arrayBuffer());
    filename = basename(file);
  } else if (stdinBytes && stdinBytes.byteLength > 0) {
    data = stdinBytes;
    filename = `bubo-digest-${new Date().toISOString().slice(0, 10)}.epub`;
  } else {
    return usageRefusal(path, command);
  }

  if (!host) {
    process.stderr.write("Looking for a Crosspoint on the local network...\n");
    const device = await discoverDevice();
    if (!device) {
      throw new Error("No Crosspoint found on the network. Is it awake? You can point at it directly with --host <ip>.");
    }
    host = device.host;
    port = device.port;
    process.stderr.write(`Found device at ${host}:${port}\n`);
  }

  process.stderr.write(`Uploading ${filename} (${(data.byteLength / 1024).toFixed(0)} KB)...\n`);
  await uploadEpub(host, port, filename, data, (sent, total) => {
    process.stderr.write(`\r${Math.round((sent / total) * 100)}%`);
  });
  process.stderr.write("\n");
  return `Sent ${filename} to Crosspoint at ${host}:${port}`;
}
