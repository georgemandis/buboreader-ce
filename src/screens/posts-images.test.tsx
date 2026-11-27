import { test, expect, beforeEach, afterEach, afterAll, describe } from "bun:test";
import React from "react";
import { Database } from "bun:sqlite";
import { PNG } from "pngjs";
import { openDatabase, closeDatabase } from "../db/database";
import * as q from "../db/queries";
import { clearPostCache } from "../render/post-cache";
import { PostsScreen } from "./posts";
import { mountScreen } from "../test/ink-harness";
import { setDetectedProtocol } from "../images/terminal-caps";

const ESC = "\x1b";
// Tiny red PNG served over HTTP so the viewer's fetch path is real.
const png = (() => { const p = new PNG({ width: 4, height: 4 }); p.data.fill(0); for (let i = 0; i < 16; i++) { p.data[i * 4] = 200; p.data[i * 4 + 3] = 255; } return new Uint8Array(PNG.sync.write(p)); })();
const server = Bun.serve({ port: 0, fetch(req) { return new URL(req.url).pathname.endsWith(".png") ? new Response(png, { headers: { "content-type": "image/png" } }) : new Response("x", { status: 404 }); } });
afterAll(() => server.stop(true));
const base = () => `http://127.0.0.1:${server.port}`;

let db: Database;
beforeEach(() => {
  clearPostCache();
  db = openDatabase(":memory:");
  q.ensureUser(db, "u");
  const f = q.addFeed(db, "u", "https://df.example/feed", "Daring Fireball", "https://df.example");
  q.upsertFeedItems(db, f, [
    { guid: "pics", title: "Post with pictures", link: `${base()}/post/`, content: `<p>Intro</p><img src="/one.png" alt="First picture"><p>mid</p><img src="${base()}/two.png" alt="Second picture"><p>end</p>`, summary: "", pubDate: "2026-01-03T00:00:00Z", author: "" },
    { guid: "plain", title: "Plain post", link: "https://x/plain", content: "<p>No pictures here</p>", summary: "", pubDate: "2026-01-02T00:00:00Z", author: "" },
  ] as any);
});
afterEach(() => closeDatabase(db));
const mount = () => mountScreen(<PostsScreen db={db} userId="u" filter="unread" onBack={() => {}} />, { columns: 120, rows: 30 });
const settle = () => new Promise(r => setTimeout(r, 400));

describe("PostsScreen / image viewer", () => {
  test("i opens the viewer on the first image and renders half-blocks when that is the protocol", async () => {
    setDetectedProtocol("halfblock");
    const s = mount();
    expect(s.lastFrame()).toContain("[image 1: First picture]");
    await s.type("i"); await settle();
    const f = s.lastFrame();
    expect(f).toContain("image 1 of 2: First picture");
    expect(f).toContain("▀");
    expect(f).not.toContain("[image 1: First picture]");
    await s.unmount();
  });
  test("n/p cycle images and Esc closes back to the article", async () => {
    setDetectedProtocol("halfblock");
    const s = mount();
    await s.type("i"); await settle();
    await s.type("n"); await settle();
    expect(s.lastFrame()).toContain("image 2 of 2: Second picture");
    await s.type("p"); await settle();
    expect(s.lastFrame()).toContain("image 1 of 2");
    await s.type(ESC);
    expect(s.lastFrame()).toContain("[image 1: First picture]");
    expect(s.lastFrame()).not.toContain("image 1 of 2");
    await s.unmount();
  });
  test("i on a post without images shows a notice instead", async () => {
    const s = mount();
    await s.type("j"); await s.type("i");
    expect(s.lastFrame()).toContain("No images in this post");
    await s.unmount();
  });
  test("kitty protocol: image bytes go to stdout positioned after the frame, and close deletes placements", async () => {
    setDetectedProtocol("kitty");
    const s = mount();
    await s.type("i"); await settle();
    const out = s.output();
    const at = out.indexOf("\x1b_Ga=T,f=100,");
    expect(at).toBeGreaterThan(0);
    expect(out.slice(at - 40, at)).toMatch(/\x1b7\x1b\[\d+;\d+H$/); // DECSC + absolute cursor move right before the image
    await s.type(ESC); await settle();
    expect(s.output().slice(at)).toContain("\x1b_Ga=d,d=A,q=2\x1b\\");
    setDetectedProtocol("halfblock");
    await s.unmount();
  });
});

describe("PostsScreen / image viewer cleanup", () => {
  test("closing never asks Ink to clear the screen (that left it blank)", async () => {
    setDetectedProtocol("kitty");
    const s = mount();
    await s.type("i"); await settle();
    const before = s.output().length;
    await s.type(ESC); await settle();
    const after = s.output().slice(before);
    expect(after).toContain("\x1b_Ga=d,d=A,q=2\x1b\\");
    expect(after).not.toContain("\x1b[2J");
    expect(s.lastFrame()).toContain("[image 1: First picture]");
    setDetectedProtocol("halfblock");
    await s.unmount();
  });
  test("iTerm2: cycling erases the previous image's cells before the next frame", async () => {
    setDetectedProtocol("iterm2");
    const s = mount();
    await s.type("i"); await settle();
    const before = s.output().length;
    await s.type("n"); await settle();
    const after = s.output().slice(before);
    const erase = after.indexOf("\x1b7\x1b[0m\x1b[");
    const draw = after.indexOf("\x1b]1337;File=");
    expect(erase).toBeGreaterThanOrEqual(0);
    expect(draw).toBeGreaterThan(erase);
    await s.type(ESC); await settle();
    expect(s.output().slice(before + draw)).toContain("\x1b7\x1b[0m\x1b[");
    expect(s.lastFrame()).toContain("[image 1: First picture]");
    setDetectedProtocol("halfblock");
    await s.unmount();
  });
});
