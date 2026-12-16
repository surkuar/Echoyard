import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execute } from "./execute";
import { newTimingRecord, timings } from "./timing";
import type { ProxyRequest, ProxyResponse } from "./types";

const fixture = (name: string) =>
  readFileSync(path.join(process.cwd(), "src/lib/__fixtures__/tls", name));

/** Answers after 40 ms, then finishes the body 40 ms later. */
const slow: http.RequestListener = (_req, res) => {
  setTimeout(() => {
    res.write("a");
    setTimeout(() => res.end("b"), 40);
  }, 40);
};

const plain = http.createServer(slow);
const secure = https.createServer(
  { key: fixture("server.key"), cert: fixture("server.crt") },
  slow,
);
let plainUrl: string;
let secureUrl: string;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-timing-"));
  process.env.ECHOYARD_DATA_DIR = dir;
  for (const s of [plain, secure])
    await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  const port = (s: http.Server) => (s.address() as AddressInfo).port;
  plainUrl = `http://localhost:${port(plain)}/`;
  secureUrl = `https://localhost:${port(secure)}/`;
});
afterAll(async () => {
  for (const s of [plain, secure]) {
    s.closeAllConnections();
    s.close();
  }
  delete process.env.ECHOYARD_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

async function send(input: Partial<ProxyRequest> & { url: string }) {
  const { result } = await execute({ method: "GET", headers: [], ...input });
  expect(result).toMatchObject({ ok: true });
  return result as ProxyResponse;
}

const sum = (r: ProxyResponse) => {
  const t = r.timings!;
  return t.dnsMs + t.connectMs + t.tlsMs + t.waitMs + t.downloadMs;
};

describe("response timings (#94)", () => {
  it("splits the time into phases that add up to the total", async () => {
    const first = await send({ url: plainUrl });
    expect(first.timings!.waitMs).toBeGreaterThanOrEqual(30);
    expect(first.timings!.downloadMs).toBeGreaterThanOrEqual(30);
    expect(first.timings!.tlsMs).toBe(0);
    expect(Math.abs(sum(first) - first.timeMs)).toBeLessThanOrEqual(2);
  });

  it("has no connection phases on a reused connection", async () => {
    await send({ url: plainUrl });
    const again = await send({ url: plainUrl });
    expect(again.timings).toMatchObject({ dnsMs: 0, connectMs: 0, tlsMs: 0 });
  });

  it("times a TLS handshake", async () => {
    const r = await send({ url: secureUrl, insecure: true });
    // A handshake with a 2048-bit key takes a few milliseconds.
    expect(r.timings!.tlsMs).toBeGreaterThan(0);
    expect(Math.abs(sum(r) - r.timeMs)).toBeLessThanOrEqual(2);
  });

  it("never reports negative waiting", () => {
    const record = { ...newTimingRecord(), connectMs: 50 };
    expect(timings(record, 0, 10).waitMs).toBe(0);
  });
});
