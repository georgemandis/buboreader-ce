import dgram from "node:dgram";
import { networkInterfaces } from "node:os";

// Protocol constants from the official Calibre plugin
// (github.com/crosspoint-reader/calibre-plugins, crosspoint_reader/ws_client.py)
const DISCOVERY_PORTS = [8134, 54982, 48123, 39001, 44044, 59678];
const DISCOVERY_PAYLOAD = "hello";
const CHUNK_SIZE = 2048; // device buffer cap (driver.py caps chunk_size at 2048)
const MAX_BUFFERED = 16 * CHUNK_SIZE;

export function parseDiscoveryReply(text: string): number {
  const semi = text.indexOf(";");
  if (semi === -1) return 81;
  const port = parseInt(text.slice(semi + 1).split(",")[0].trim(), 10);
  return Number.isFinite(port) && port > 0 ? port : 81;
}

function broadcastAddresses(): string[] {
  const addrs = new Set<string>(["255.255.255.255"]);
  for (const ifaces of Object.values(networkInterfaces())) {
    for (const iface of ifaces ?? []) {
      if (iface.family !== "IPv4" || iface.internal) continue;
      const ip = iface.address.split(".").map(Number);
      const mask = iface.netmask.split(".").map(Number);
      addrs.add(ip.map((octet, i) => (octet & mask[i]) | (~mask[i] & 255)).join("."));
    }
  }
  return [...addrs];
}

export function discoverDevice(timeoutMs = 2000): Promise<{ host: string; port: number } | null> {
  return new Promise((resolve) => {
    const sock = dgram.createSocket("udp4");
    let settled = false;
    const finish = (result: { host: string; port: number } | null) => {
      if (settled) return;
      settled = true;
      try { sock.close(); } catch {}
      resolve(result);
    };

    sock.on("message", (msg, rinfo) => {
      const text = msg.toString("utf8");
      if (!text.startsWith("crosspoint")) return;
      finish({ host: rinfo.address, port: parseDiscoveryReply(text) });
    });
    sock.on("error", () => finish(null));

    sock.bind(() => {
      try { sock.setBroadcast(true); } catch {}
      for (const addr of broadcastAddresses()) {
        for (const port of DISCOVERY_PORTS) {
          sock.send(DISCOVERY_PAYLOAD, port, addr, () => { /* per-target send errors are fine */ });
        }
      }
    });

    setTimeout(() => finish(null), timeoutMs);
  });
}

export async function uploadEpub(
  host: string,
  port: number,
  filename: string,
  data: Uint8Array,
  onProgress?: (sent: number, total: number) => void
): Promise<void> {
  const ws = new WebSocket(`ws://${host}:${port}/`);
  ws.binaryType = "arraybuffer";

  try {
    await new Promise<void>((resolve, reject) => {
      ws.onopen = () => resolve();
      ws.onerror = () => reject(new Error(`Could not connect to ws://${host}:${port}/`));
    });

    // START → READY handshake
    const ready = await new Promise<string>((resolve, reject) => {
      ws.onmessage = (ev) => { if (typeof ev.data === "string") resolve(ev.data); };
      ws.onclose = () => reject(new Error("Connection closed during handshake"));
      ws.onerror = () => reject(new Error("WebSocket error during handshake"));
      ws.send(`START:${filename}:${data.byteLength}:/`);
    });
    if (ready.startsWith("ERROR")) throw new Error(ready);
    if (ready !== "READY") throw new Error(`Unexpected device response: ${ready}`);

    // Register the DONE/ERROR listener BEFORE streaming — the device may
    // send status messages mid-transfer.
    const done = new Promise<void>((resolve, reject) => {
      ws.onmessage = (ev) => {
        if (typeof ev.data !== "string") return;
        if (ev.data === "DONE") resolve();
        else if (ev.data.startsWith("ERROR")) reject(new Error(ev.data));
        // other status lines are informational; ignore
      };
      ws.onclose = () => reject(new Error("Connection closed before DONE"));
      ws.onerror = () => reject(new Error("WebSocket error during transfer"));
    });

    for (let off = 0; off < data.byteLength; off += CHUNK_SIZE) {
      ws.send(data.subarray(off, Math.min(off + CHUNK_SIZE, data.byteLength)));
      onProgress?.(Math.min(off + CHUNK_SIZE, data.byteLength), data.byteLength);
      // Don't overrun the device's small buffers
      while (ws.bufferedAmount > MAX_BUFFERED) await Bun.sleep(5);
    }

    await done;
  } finally {
    try { ws.close(); } catch {}
  }
}
