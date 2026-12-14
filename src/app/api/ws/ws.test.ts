import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MAX_MESSAGE_BYTES,
  MAX_SOCKETS,
  messageEvent,
} from "@/lib/socketRelay";
import type { SocketEvent, SocketRequest } from "@/lib/socketTypes";
import { createSocketServer } from "../../../../e2e/socket-server.mjs";
import { DELETE, POST as SEND } from "./[id]/route";
import { POST } from "./route";

let server: Server;
let base: string;
let dir: string;

beforeAll(async () => {
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-ws-"));
  process.env.ECHOYARD_DATA_DIR = dir;
  server = createSocketServer();
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  base = `127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.closeAllConnections();
  server.close();
  delete process.env.ECHOYARD_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

const post = (body: unknown, signal?: AbortSignal) =>
  POST(
    new Request("http://localhost/api/ws", {
      method: "POST",
      body: typeof body === "string" ? body : JSON.stringify(body),
      signal,
    }),
  );

/** Open a connection and return its events one at a time. */
async function connect(input: Partial<SocketRequest>, signal?: AbortSignal) {
  const res = await post({ headers: [], ...input }, signal);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  const queue: SocketEvent[] = [];
  let pending = "";
  const next = async (): Promise<SocketEvent | undefined> => {
    while (!queue.length) {
      const { done, value } = await reader.read();
      if (done) return undefined;
      const lines = (pending + decoder.decode(value)).split("\n");
      pending = lines.pop()!;
      queue.push(...lines.map((l) => JSON.parse(l) as SocketEvent));
    }
    return queue.shift();
  };
  return { res, next, cancel: () => reader.cancel() };
}

const context = (id: string) => ({ params: Promise.resolve({ id }) });
const send = (id: string, body: string) =>
  SEND(
    new Request("http://localhost/api/ws/x", { method: "POST", body }),
    context(id),
  );

describe("/api/ws (#57)", () => {
  it("connects with headers, sends, receives and closes", async () => {
    const { res, next } = await connect({
      url: `ws://${base}/chat?room=1`,
      headers: [
        ["Authorization", "Bearer t"],
        ["Sec-WebSocket-Protocol", "json, text"],
        ["Sec-WebSocket-Key", "ignored"],
      ],
    });
    expect(res.headers.get("cache-control")).toContain("no-transform");
    const open = await next();
    expect(open).toMatchObject({ type: "open", protocol: "json" });
    const { id } = open as { id: string };

    const hello = (await next()) as { data: string };
    expect(JSON.parse(hello.data)).toMatchObject({
      path: "/chat?room=1",
      headers: { authorization: "Bearer t" },
    });

    expect((await send(id, '{"data":"héllo"}')).status).toBe(204);
    expect(await next()).toMatchObject({
      type: "message",
      data: "héllo",
      binary: false,
      size: 6,
    });
    await send(id, '{"data":"bye"}');
    expect(await next()).toMatchObject({ type: "close", code: 1000 });
    expect(await next()).toBeUndefined();
    expect((await send(id, '{"data":"late"}')).status).toBe(409);
  });

  it("takes http URLs, and closes when asked or when the page leaves", async () => {
    const first = await connect({ url: `http://${base}/` });
    const { id } = (await first.next()) as { id: string };
    await first.next();
    expect((await DELETE(new Request("http://x"), context(id))).status).toBe(
      204,
    );
    expect(await first.next()).toMatchObject({ type: "close" });

    const page = new AbortController();
    const second = await connect({ url: `ws://${base}/` }, page.signal);
    const opened = (await second.next()) as { id: string };
    page.abort();
    expect((await send(opened.id, '{"data":"x"}')).status).toBe(409);

    const third = await connect({ url: `ws://${base}/` });
    const last = (await third.next()) as { id: string };
    await third.cancel();
    expect((await send(last.id, '{"data":"x"}')).status).toBe(409);
  });

  it("uses the certificate settings for wss://", async () => {
    const tls = (name: string) =>
      path.join(process.cwd(), "src/lib/__fixtures__/tls", name);
    const secure = https.createServer({
      key: readFileSync(tls("server.key")),
      cert: readFileSync(tls("server.crt")),
    });
    secure.on("upgrade", server.listeners("upgrade")[0] as () => void);
    await new Promise<void>((r) => secure.listen(0, "127.0.0.1", r));
    const url = `wss://127.0.0.1:${(secure.address() as AddressInfo).port}/`;
    const first = async (input: Partial<SocketRequest>) => {
      const c = await connect({ url, ...input });
      const event = await c.next();
      await c.cancel();
      return event;
    };

    expect(await first({})).toMatchObject({
      type: "error",
      error: expect.stringMatching(/certificate/i),
    });
    expect(await first({ insecure: true })).toMatchObject({ type: "open" });
    await writeFile(
      path.join(dir, "settings.json"),
      JSON.stringify({ caFile: tls("ca.crt") }),
    );
    expect(await first({})).toMatchObject({ type: "open" });
    await rm(path.join(dir, "settings.json"));
    secure.closeAllConnections();
    secure.close();
  });

  it("says why it couldn't connect", async () => {
    const errorFor = async (url: string) => {
      const { next } = await connect({ url });
      const first = await next();
      while (await next()) {
        // Read to the end.
      }
      return (first as { error: string }).error;
    };
    expect(await errorFor(`ws://${base}/refuse`)).toBe(
      "The server answered 401 instead of opening a WebSocket.",
    );
    // A port that was just freed, so nothing listens on it.
    const gone = createSocketServer();
    await new Promise<void>((r) => gone.listen(0, "127.0.0.1", r));
    const { port } = gone.address() as AddressInfo;
    await new Promise((r) => gone.close(r));
    expect(await errorFor(`ws://127.0.0.1:${port}/`)).toContain(
      `Couldn't connect to 127.0.0.1:${port}. ECONNREFUSED`,
    );
  });

  it("refuses bad requests", async () => {
    expect((await post("{")).status).toBe(400);
    for (const url of ["", "ftp://x.test"]) {
      const res = await post({ url, headers: [] });
      expect(res.status).toBe(400);
    }
    const bad = await post({ url: `ws://${base}`, headers: [["a b", "1"]] });
    expect((await bad.json()).error).toBe("Invalid header: a b");
    expect((await send("nope", "{}")).status).toBe(400);
    expect((await send("nope", '{"data":"x"}')).status).toBe(409);
  });

  it("limits how many connections are open", async () => {
    const open = [];
    for (let i = 0; i < MAX_SOCKETS; i++) {
      const c = await connect({ url: `ws://${base}/` });
      await c.next();
      open.push(c);
    }
    expect((await post({ url: `ws://${base}/`, headers: [] })).status).toBe(
      429,
    );
    await Promise.all(open.map((c) => c.cancel()));
  });

  it("cuts very large messages and passes binary as base64", () => {
    const big = messageEvent("a".repeat(MAX_MESSAGE_BYTES + 5));
    expect(big).toMatchObject({
      truncated: true,
      size: MAX_MESSAGE_BYTES + 5,
    });
    expect(messageEvent(new Uint8Array([1, 2, 3]).buffer)).toMatchObject({
      binary: true,
      data: "AQID",
      size: 3,
    });
  });
});
