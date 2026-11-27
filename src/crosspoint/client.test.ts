import { describe, it, expect, afterAll } from "bun:test";
import { parseDiscoveryReply, uploadEpub } from "./client";

describe("parseDiscoveryReply", () => {
  it("extracts the port", () => {
    expect(parseDiscoveryReply("crosspoint;8080")).toBe(8080);
    expect(parseDiscoveryReply("crosspoint;81,extra")).toBe(81);
  });
  it("defaults to 81 on malformed replies", () => {
    expect(parseDiscoveryReply("crosspoint")).toBe(81);
    expect(parseDiscoveryReply("crosspoint;abc")).toBe(81);
  });
});

describe("uploadEpub", () => {
  function mockDevice(behavior: "ok" | "reject-start" | "error-mid") {
    const received: Uint8Array[] = [];
    const server = Bun.serve<{ expected: number }>({
      port: 0,
      fetch(req, srv) {
        if (srv.upgrade(req, { data: { expected: 0 } })) return;
        return new Response("not ws", { status: 400 });
      },
      websocket: {
        message(ws, msg) {
          if (typeof msg === "string") {
            if (!msg.startsWith("START:")) { ws.send("ERROR:bad start"); return; }
            if (behavior === "reject-start") { ws.send("ERROR:device full"); return; }
            ws.data.expected = parseInt(msg.split(":")[2], 10);
            ws.send("READY");
          } else {
            received.push(new Uint8Array(msg as ArrayBuffer));
            const got = received.reduce((s, c) => s + c.byteLength, 0);
            if (behavior === "error-mid") { ws.send("ERROR:write failed"); return; }
            if (got >= ws.data.expected) ws.send("DONE");
          }
        },
      },
    });
    return { server, received };
  }

  it("streams the file and resolves on DONE", async () => {
    const { server, received } = mockDevice("ok");
    const data = new Uint8Array(5000).fill(7); // > 2 chunks
    const progress: number[] = [];
    await uploadEpub("localhost", server.port, "test.epub", data, (sent) => progress.push(sent));
    expect(received.reduce((s, c) => s + c.byteLength, 0)).toBe(5000);
    expect(Math.max(...progress)).toBe(5000);
    server.stop();
  });

  it("rejects when the device answers ERROR to START", async () => {
    const { server } = mockDevice("reject-start");
    await expect(uploadEpub("localhost", server.port, "t.epub", new Uint8Array(10))).rejects.toThrow("device full");
    server.stop();
  });

  it("rejects on mid-transfer ERROR", async () => {
    const { server } = mockDevice("error-mid");
    await expect(uploadEpub("localhost", server.port, "t.epub", new Uint8Array(5000))).rejects.toThrow("write failed");
    server.stop();
  });
});
