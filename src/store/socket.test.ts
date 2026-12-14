import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { runItems } from "@/lib/runner";
import { toOpenApi } from "@/lib/formats/openapi";
import type { CollectionFolder } from "@/lib/types";
import { methodBadge, newRequest } from "@/lib/utils";
import { useAppStore } from "./useAppStore";
import { useSocketStore } from "./useSocketStore";

const initial = useAppStore.getState();
const app = () => useAppStore.getState();
const sockets = () => useSocketStore.getState();
const session = () => sockets().sessions[app().draft.id];

/** A relay reply that is fed by hand. */
function relay() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start: (c) => void (controller = c),
  });
  return {
    body,
    emit: (event: object) =>
      controller.enqueue(
        new TextEncoder().encode(`${JSON.stringify(event)}\n`),
      ),
    end: () => controller.close(),
  };
}

const at = "2026-12-14T10:00:00.000Z";

beforeEach(() => {
  useAppStore.setState(initial, true);
  useSocketStore.setState({ sessions: {} });
});
afterEach(() => vi.unstubAllGlobals());

describe("WebSocket requests (#57)", () => {
  it("are recognised by their URL", () => {
    app().setUrl("wss://x.test/live");
    expect(app().draft.kind).toBe("websocket");
    expect(newRequest({ url: "ws://x.test" }).kind).toBe("websocket");
    expect(newRequest({ url: "https://x.test" }).kind).toBeUndefined();
    expect(methodBadge(app().draft).label).toBe("WS");
    expect(methodBadge({ method: "DELETE" }).label).toBe("DEL");
  });

  it("are left out of runs and OpenAPI", () => {
    const folder: CollectionFolder = {
      id: "c",
      type: "folder",
      name: "C",
      children: [
        {
          id: "w",
          type: "request",
          request: newRequest({ name: "Live", url: "ws://x.test" }),
        },
      ],
    };
    expect(runItems(folder)).toEqual([]);
    expect(toOpenApi(folder).warnings).toEqual([
      '"Live" was left out: OpenAPI can\'t describe WebSockets.',
    ]);
  });

  it("build the handshake with variables, auth and cookies", () => {
    app().setGlobals([
      { id: "1", key: "host", value: "x.test", enabled: true },
    ]);
    app().setCookieJar([
      {
        name: "sid",
        value: "1",
        domain: "x.test",
        path: "/",
        secure: true,
        httpOnly: false,
        hostOnly: true,
      } as never,
    ]);
    app().updateDraft({
      kind: "websocket",
      url: "wss://{{host}}/live",
      auth: { type: "bearer", token: "t" },
      skipTlsVerify: true,
    });
    expect(app().socketRequest(app().draft)).toMatchObject({
      url: "https://x.test/live",
      headers: [
        ["Authorization", "Bearer t"],
        ["Cookie", "sid=1"],
      ],
      insecure: true,
    });
    expect(() =>
      app().socketRequest({
        ...app().draft,
        auth: { type: "digest", username: "a", password: "b" },
      }),
    ).toThrow("aren't supported for WebSocket");
  });

  it("logs what happens, sends messages and disconnects", async () => {
    const server = relay();
    const calls: [string, RequestInit][] = [];
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
      calls.push([url, init]);
      return url === "/api/ws"
        ? new Response(server.body)
        : new Response(null, { status: 204 });
    });
    app().updateDraft({
      kind: "websocket",
      url: "ws://x.test",
      message: "hi {{who}}",
      variables: [{ id: "v", key: "who", value: "you", enabled: true }],
    });
    // Not connected yet: nothing is sent.
    await sockets().send(app().draft);
    expect(calls).toEqual([]);

    const done = sockets().connect(app().draft);
    expect(session().status).toBe("connecting");
    await sockets().connect(app().draft);
    server.emit({ type: "open", id: "s1", protocol: "json", at });
    await vi.waitFor(() => expect(session().status).toBe("open"));
    await sockets().send(app().draft);
    server.emit({
      type: "message",
      data: "yo",
      binary: false,
      size: 2,
      at,
    });
    server.emit({ type: "error", error: "boom", at });
    server.emit({ type: "close", code: 1001, reason: "away", at });
    server.end();
    await done;
    expect(calls.map((c) => c[0])).toEqual(["/api/ws", "/api/ws/s1"]);
    expect(calls[1][1].body).toBe('{"data":"hi you"}');
    expect(session().status).toBe("closed");
    expect(session().log.map((e) => [e.kind, e.text])).toEqual([
      ["info", "Connecting to http://x.test"],
      ["info", "Connected (subprotocol json)"],
      ["sent", "hi you"],
      ["received", "yo"],
      ["error", "boom"],
      ["info", "Closed (1001: away)"],
    ]);
    sockets().clear(app().draft.id);
    expect(session().log).toEqual([]);
  });

  it("closes the connection of a draft that goes away", async () => {
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      signal = init.signal!;
      return new Response(relay().body);
    });
    app().setUrl("ws://x.test");
    const id = app().draft.id;
    void sockets().connect(app().draft);
    await vi.waitFor(() => expect(signal).toBeDefined());
    app().closeTab(app().activeTabId);
    app().confirmClose();
    expect(signal!.aborted).toBe(true);
    expect(sockets().sessions[id]).toBeUndefined();
  });

  it("shows why a connection was refused", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ error: "Invalid URL" }, { status: 400 }),
    );
    app().setUrl("ws://x.test");
    await sockets().connect(app().draft);
    expect(session().log.at(-1)).toMatchObject({
      kind: "error",
      text: "Invalid URL",
    });
  });
});
