/**
 * Where a request's time went (#94). Node's HTTP client announces what it is
 * doing on diagnostics channels, so connections are made and reused exactly as
 * before; a reused one just has no DNS, TCP or TLS phase. Server only.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { subscribe } from "node:diagnostics_channel";
import type { Socket } from "node:net";
import type { ResponseTimings } from "./types";

/** Times gathered while one request (and its redirects) is sent. */
export interface TimingRecord {
  dnsMs: number;
  connectMs: number;
  tlsMs: number;
  /** A connection is being opened for this request. */
  connecting?: boolean;
  /** When the latest response started arriving. */
  firstByte?: number;
}

export const newTimingRecord = (): TimingRecord => ({
  dnsMs: 0,
  connectMs: 0,
  tlsMs: 0,
});

interface Hooks {
  current: AsyncLocalStorage<TimingRecord>;
}

function watchSocket(record: TimingRecord, socket: Socket): void {
  let from = performance.now();
  const since = () => {
    const now = performance.now();
    const taken = now - from;
    from = now;
    return taken;
  };
  socket.once("lookup", () => (record.dnsMs += since()));
  socket.once("connect", () => (record.connectMs += since()));
  socket.once("secureConnect", () => (record.tlsMs += since()));
}

function install(): Hooks {
  const current = new AsyncLocalStorage<TimingRecord>();
  // Later events don't run in the caller's context, so go by request object.
  const requests = new WeakMap<object, TimingRecord>();

  subscribe("undici:request:create", (message) => {
    const record = current.getStore();
    if (record) requests.set((message as { request: object }).request, record);
  });
  subscribe("undici:client:beforeConnect", () => {
    const record = current.getStore();
    if (record) record.connecting = true;
  });
  subscribe("net.client.socket", (message) => {
    const record = current.getStore();
    if (record?.connecting)
      watchSocket(record, (message as { socket: Socket }).socket);
  });
  for (const name of ["connected", "connectError"])
    subscribe(`undici:client:${name}`, () => {
      const record = current.getStore();
      if (record) record.connecting = false;
    });
  subscribe("undici:request:headers", (message) => {
    const record = requests.get((message as { request: object }).request);
    if (record) record.firstByte = performance.now();
  });
  return { current };
}

// Subscribe once, even when this module is loaded again in development.
const shared = globalThis as { echoyardTiming?: Hooks };

/** Run `send`, noting its connection and response times in `record`. */
export function timed<T>(record: TimingRecord, send: () => Promise<T>) {
  shared.echoyardTiming ??= install();
  return shared.echoyardTiming.current.run(record, send);
}

/**
 * The phases of a request that started at `started` and was fully read at
 * `ended`. Whatever isn't connecting or downloading is waiting for the server,
 * so the phases add up to the total.
 */
export function timings(
  record: TimingRecord,
  started: number,
  ended: number,
): ResponseTimings {
  const total = Math.round(ended - started);
  const dnsMs = Math.round(record.dnsMs);
  const connectMs = Math.round(record.connectMs);
  const tlsMs = Math.round(record.tlsMs);
  const downloadMs = record.firstByte
    ? Math.round(ended - record.firstByte)
    : 0;
  const waitMs = Math.max(0, total - dnsMs - connectMs - tlsMs - downloadMs);
  return { dnsMs, connectMs, tlsMs, waitMs, downloadMs };
}
