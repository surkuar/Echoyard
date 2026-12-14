import { randomUUID } from "node:crypto";
import { Agent, type Dispatcher, WebSocket } from "undici";
import { createConnections } from "./connections";
import type { NetworkSettings } from "./networkSettings";
import type { SocketEvent, SocketRequest } from "./socketTypes";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS } from "./timeout";

/**
 * A browser can't set headers on a WebSocket, so the server holds the
 * connection: it streams what happens to the page as JSON lines and takes
 * messages to send by id.
 */

export const MAX_SOCKETS = 20;
/** The most of one message that is passed on to the browser. */
export const MAX_MESSAGE_BYTES = 1024 * 1024;
/** How much may wait for a slow browser before the connection is closed. */
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;

// Shared by the route modules, and kept over hot reloads.
const KEY = Symbol.for("echoyard.sockets");
const g = globalThis as unknown as { [KEY]?: Map<string, WebSocket> };
const sockets = () => (g[KEY] ??= new Map());

/** Headers the WebSocket handshake sets itself. */
const OWN_HEADERS =
  /^(host|connection|upgrade|content-length|transfer-encoding|sec-websocket-.*)$/i;

export class RelayError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

function socketUrl(text: string): URL {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw new RelayError(`Invalid URL: ${text || "(empty)"}`);
  }
  if (url.protocol === "http:") url.protocol = "ws:";
  if (url.protocol === "https:") url.protocol = "wss:";
  if (url.protocol !== "ws:" && url.protocol !== "wss:")
    throw new RelayError("A WebSocket URL starts with ws:// or wss://.");
  return url;
}

/**
 * Why a handshake failed, which undici's error event doesn't say: the status
 * of an answer other than a switch to WebSocket, or why connecting failed.
 */
function watchHandshake(base: Dispatcher) {
  const failure: { status?: number; reason?: string } = {};
  const dispatcher = base.compose(
    (dispatch) => (options, handler) =>
      dispatch(
        options,
        new Proxy(handler, {
          get(target, key) {
            const value: unknown = Reflect.get(target, key);
            if (typeof value !== "function") return value;
            return (...args: unknown[]) => {
              if (key === "onResponseStart") failure.status = args[1] as number;
              if (key === "onResponseError") {
                const e = args[1] as Error & { code?: unknown };
                failure.reason =
                  typeof e.code === "string"
                    ? `${e.code}: ${e.message}`
                    : e.message;
              }
              return value.apply(target, args) as unknown;
            };
          },
        }),
      ),
  );
  return { dispatcher, failure };
}

const now = () => new Date().toISOString();

/** A received message as it is passed to the browser. */
export function messageEvent(data: unknown): SocketEvent {
  const binary = typeof data !== "string";
  const bytes = binary
    ? Buffer.from(data as ArrayBuffer)
    : Buffer.from(data, "utf8");
  const truncated = bytes.byteLength > MAX_MESSAGE_BYTES;
  const part = truncated ? bytes.subarray(0, MAX_MESSAGE_BYTES) : bytes;
  return {
    type: "message",
    data: part.toString(binary ? "base64" : "utf8"),
    binary,
    size: bytes.byteLength,
    ...(truncated ? { truncated } : {}),
    at: now(),
  };
}

/** Connect, and return the stream of what happens until the socket closes. */
export async function openSocket(
  input: SocketRequest,
  settings: NetworkSettings,
  /** Aborts when the browser goes away. */
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  const url = socketUrl(input.url);
  if (sockets().size >= MAX_SOCKETS)
    throw new RelayError(
      `There are already ${MAX_SOCKETS} WebSocket connections open.`,
      429,
    );

  const headers = new Headers();
  const protocols: string[] = [];
  for (const [k, v] of input.headers ?? []) {
    if (k.toLowerCase() === "sec-websocket-protocol")
      protocols.push(...v.split(",").map((p) => p.trim()));
    if (!k || OWN_HEADERS.test(k)) continue;
    try {
      headers.append(k, v);
    } catch {
      throw new RelayError(`Invalid header: ${k}`);
    }
  }

  // The handshake is an HTTP request; settings are matched on that URL.
  const http = new URL(url);
  http.protocol = url.protocol === "wss:" ? "https:" : "http:";
  const connections = createConnections(
    settings,
    input.insecure === true ? http.origin : undefined,
  );
  let dispatcher: Dispatcher;
  try {
    dispatcher =
      (await connections.dispatcherFor(http, { tunnel: true })) ?? new Agent();
  } catch (err) {
    throw new RelayError((err as Error).message);
  }

  const id = randomUUID();
  const watch = watchHandshake(dispatcher);
  let socket: WebSocket;
  try {
    socket = new WebSocket(url, {
      headers: Object.fromEntries(headers),
      protocols: protocols.filter(Boolean),
      dispatcher: watch.dispatcher,
    });
  } catch (err) {
    void dispatcher.destroy();
    throw new RelayError((err as Error).message);
  }
  socket.binaryType = "arraybuffer";
  sockets().set(id, socket);

  const encoder = new TextEncoder();
  let done = false;
  let release = () => {};

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const emit = (event: SocketEvent) => {
          if (!done)
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        };
        const timeoutMs = Math.min(
          Math.max(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1),
          MAX_TIMEOUT_MS,
        );
        let failed = false;
        const fail = (error: string) => {
          if (!failed) emit({ type: "error", error, at: now() });
          failed = true;
        };
        const timer = setTimeout(() => {
          fail(`Couldn't connect within ${timeoutMs} ms.`);
          socket.close();
        }, timeoutMs);

        const finish = () => {
          if (done) return;
          done = true;
          release();
          controller.close();
        };
        release = () => {
          clearTimeout(timer);
          sockets().delete(id);
          signal.removeEventListener("abort", leave);
          void dispatcher.destroy();
        };
        const leave = () => {
          socket.close();
          finish();
        };
        if (signal.aborted) return leave();
        signal.addEventListener("abort", leave);

        socket.addEventListener("open", () => {
          clearTimeout(timer);
          emit({ type: "open", id, protocol: socket.protocol, at: now() });
        });
        socket.addEventListener("message", (e) => {
          emit(messageEvent(e.data));
          if ((controller.desiredSize ?? 0) < 0) {
            fail("Closed: messages arrived faster than the page read them.");
            socket.close();
          }
        });
        socket.addEventListener("error", () => {
          const { status, reason = "" } = watch.failure;
          fail(
            status && status !== 101
              ? `The server answered ${status} instead of opening a WebSocket.`
              : `Couldn't connect to ${url.host}${connections.via(http)}. ${reason}`.trim(),
          );
        });
        socket.addEventListener("close", (e) => {
          emit({ type: "close", code: e.code, reason: e.reason, at: now() });
          finish();
        });
      },
      cancel() {
        done = true;
        socket.close();
        release();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: MAX_QUEUED_BYTES }),
  );
}

const openOne = (id: string): WebSocket => {
  const socket = sockets().get(id);
  if (!socket || socket.readyState !== WebSocket.OPEN)
    throw new RelayError("This connection isn't open.", 409);
  return socket;
};

export function sendMessage(id: string, data: string): void {
  openOne(id).send(data);
}

export function closeSocket(id: string): void {
  sockets().get(id)?.close(1000);
}
