/**
 * gRPC calls made by the local server (#98): unary calls answer like an HTTP
 * request, streaming ones are held open like a WebSocket. Server only.
 */
import { randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";
import tls from "node:tls";
import * as grpc from "@grpc/grpc-js";
import { tlsOptions } from "../connections";
import { maxResponseBytes } from "../execute";
import { type NetworkSettings, proxyFor } from "../networkSettings";
import { RelayError } from "../socketRelay";
import type { SocketEvent } from "../socketTypes";
import { DEFAULT_TIMEOUT_MS, MAX_TIMEOUT_MS } from "../timeout";
import type { ProxyResult } from "../types";
import {
  decodeMessage,
  describeServices,
  encodeMessage,
  findMethod,
  rootFromProto,
  rootFromReflection,
} from "./schema";
import type { GrpcCall, GrpcServiceInfo, GrpcTarget } from "./types";

/** Metadata gRPC sets itself. */
const OWN_METADATA =
  /^(host|connection|content-type|content-length|te|user-agent|transfer-encoding|grpc-.*)$/i;

const timeoutOf = (input: GrpcTarget) =>
  Math.min(Math.max(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1), MAX_TIMEOUT_MS);

/** The host and port, and whether to use TLS. */
export function parseTarget(text: string): { url: URL; secure: boolean } {
  const match = /^\s*(?:([a-z][\w+.-]*):\/\/)?([\s\S]*?)\/?\s*$/i.exec(text)!;
  const scheme = (match[1] ?? "grpc").toLowerCase();
  if (!["grpc", "grpcs", "http", "https"].includes(scheme))
    throw new Error("A gRPC URL starts with grpc:// or grpcs://.");
  const secure = scheme === "grpcs" || scheme === "https";
  let url: URL;
  try {
    url = new URL(`${secure ? "https" : "http"}://${match[2]}`);
  } catch {
    throw new Error(`Invalid URL: ${text || "(empty)"}`);
  }
  if (url.pathname !== "/" || url.search || url.username)
    throw new Error("A gRPC URL is only a host and port.");
  return { url, secure };
}

function metadataFrom(pairs: [string, string][]): grpc.Metadata {
  const metadata = new grpc.Metadata();
  for (const [name, value] of pairs) {
    const key = name.trim().toLowerCase();
    if (!key || OWN_METADATA.test(key)) continue;
    try {
      // Binary metadata is written in base64.
      metadata.add(
        key,
        key.endsWith("-bin") ? Buffer.from(value, "base64") : value,
      );
    } catch {
      throw new Error(`Invalid metadata: ${name}`);
    }
  }
  return metadata;
}

/** A client set up with the network settings (#59). */
async function connect(input: GrpcTarget, settings: NetworkSettings) {
  const { url, secure } = parseTarget(input.url);
  const port = url.port || (secure ? "443" : "80");
  const host = `${url.hostname}:${port}`;

  let credentials = grpc.credentials.createInsecure();
  if (secure) {
    const insecure = input.insecure === true;
    const options = await tlsOptions(url, settings, insecure);
    if (!Object.keys(options.connect).length)
      credentials = grpc.credentials.createSsl();
    else {
      const { rejectUnauthorized, ...context } = options.connect;
      credentials = grpc.credentials.createFromSecureContext(
        tls.createSecureContext(context),
        rejectUnauthorized === false
          ? { rejectUnauthorized, checkServerIdentity: () => undefined }
          : undefined,
      );
    }
  }

  let address = host;
  let via = "";
  const channel: grpc.ChannelOptions = {
    // The settings decide about proxies, not grpc's environment variables.
    "grpc.enable_http_proxy": 0,
    "grpc.max_receive_message_length": maxResponseBytes(),
  };
  const proxy = proxyFor(url, settings, process.env);
  if (proxy) {
    const at = new URL(proxy.url);
    if (at.protocol !== "http:")
      throw new Error("gRPC can only go through an http:// proxy.");
    address = `${at.hostname}:${at.port || "80"}`;
    via = ` (through the proxy ${at.host})`;
    channel["grpc.http_connect_target"] = `dns:${host}`;
    channel["grpc.default_authority"] = host;
    if (proxy.token)
      channel["grpc.http_connect_creds"] = Buffer.from(
        proxy.token.replace(/^Basic /, ""),
        "base64",
      ).toString();
  }
  return {
    client: new grpc.Client(address, credentials, channel),
    host: `${url.host}${via}`,
    href: `${secure ? "grpcs" : "grpc"}://${host}`,
  };
}

async function schema(
  input: GrpcTarget,
  client: grpc.Client,
  metadata: grpc.Metadata,
) {
  return input.protoFile.trim()
    ? rootFromProto(input.protoFile.trim())
    : rootFromReflection(
        client,
        metadata,
        new Date(Date.now() + timeoutOf(input)),
      );
}

export async function describeGrpc(
  input: GrpcTarget,
  settings: NetworkSettings,
): Promise<GrpcServiceInfo[]> {
  // With a .proto file there's nothing to connect to.
  if (input.protoFile.trim())
    return describeServices(await rootFromProto(input.protoFile.trim()));
  const { client } = await connect(input, settings);
  try {
    return describeServices(
      await schema(input, client, metadataFrom(input.metadata)),
    );
  } finally {
    client.close();
  }
}

/** Everything a call needs, ready to start. */
async function prepare(input: GrpcCall, settings: NetworkSettings) {
  if (!input.service || !input.method)
    throw new Error("Choose a service and method first.");
  const connection = await connect(input, settings);
  try {
    const metadata = metadataFrom(input.metadata);
    const root = await schema(input, connection.client, metadata);
    const method = findMethod(root, input.service, input.method);
    return { ...connection, metadata, method };
  } catch (err) {
    connection.client.close();
    throw err;
  }
}

const same = (bytes: Buffer) => bytes;

const headerPairs = (metadata: grpc.Metadata | undefined): [string, string][] =>
  Object.entries(metadata?.toJSON() ?? {}).flatMap(([key, values]) =>
    values.map((v): [string, string] => [
      key,
      typeof v === "string" ? v : Buffer.from(v).toString("base64"),
    ]),
  );

/** A unary call, answered as a response: the status is the gRPC code. */
export async function callUnary(
  input: GrpcCall,
  settings: NetworkSettings,
  signal?: AbortSignal,
): Promise<ProxyResult> {
  const started = performance.now();
  const elapsed = () => Math.round(performance.now() - started);
  const fail = (error: string): ProxyResult => ({
    ok: false,
    error,
    timeMs: elapsed(),
  });

  let ready: Awaited<ReturnType<typeof prepare>>;
  let message: Buffer;
  try {
    ready = await prepare(input, settings);
  } catch (err) {
    return fail((err as Error).message);
  }
  const { client, method, metadata, host, href } = ready;
  try {
    if (method.type !== "unary")
      return fail(
        `${input.method} is a ${method.type} method. Load the methods again.`,
      );
    message = encodeMessage(method.input, input.message);

    let headers: grpc.Metadata | undefined;
    let reply: Buffer | undefined;
    const status = await new Promise<grpc.StatusObject>((resolve) => {
      const call = client.makeUnaryRequest(
        method.path,
        same,
        same,
        message,
        metadata,
        { deadline: Date.now() + timeoutOf(input) },
        (_error, value) => (reply = value),
      );
      call.on("metadata", (m: grpc.Metadata) => (headers = m));
      call.on("status", resolve);
      signal?.addEventListener("abort", () => call.cancel(), { once: true });
    });

    const code = status.code;
    if (
      code === grpc.status.UNAVAILABLE &&
      /no connection established/i.test(status.details)
    )
      return fail(`Could not reach ${host}. ${status.details}`);
    const body =
      code === grpc.status.OK && reply
        ? decodeMessage(method.output, reply)
        : JSON.stringify(
            { code, status: grpc.status[code], message: status.details },
            null,
            2,
          );
    return {
      ok: true,
      grpc: true,
      status: code,
      statusText: grpc.status[code],
      headers: [...headerPairs(headers), ...headerPairs(status.metadata)],
      cookies: [],
      body,
      bodyEncoding: "utf8",
      contentType: "application/json",
      sizeBytes: reply?.byteLength ?? 0,
      timeMs: elapsed(),
      url: `${href}${method.path}`,
    };
  } catch (err) {
    return fail((err as Error).message);
  } finally {
    client.close();
  }
}

// ---------- streaming ----------

export const MAX_STREAMS = 20;
/** How much may wait for a slow browser before the call is cancelled. */
const MAX_QUEUED_BYTES = 8 * 1024 * 1024;

interface Open {
  write?: (message: string) => void;
  end?: () => void;
}

// Shared by the route modules, and kept over hot reloads.
const KEY = Symbol.for("echoyard.grpc");
const g = globalThis as unknown as { [KEY]?: Map<string, Open> };
const streams = () => (g[KEY] ??= new Map());

const now = () => new Date().toISOString();

/** Start a streaming call and return what happens until it ends. */
export async function openStream(
  input: GrpcCall,
  settings: NetworkSettings,
  /** Aborts when the browser goes away. */
  signal: AbortSignal,
): Promise<ReadableStream<Uint8Array>> {
  if (streams().size >= MAX_STREAMS)
    throw new RelayError(
      `There are already ${MAX_STREAMS} gRPC streams open.`,
      429,
    );
  let ready: Awaited<ReturnType<typeof prepare>>;
  try {
    ready = await prepare(input, settings);
  } catch (err) {
    throw new RelayError((err as Error).message);
  }
  const { client, method, metadata } = ready;
  let first: Buffer | undefined;
  try {
    if (method.type === "unary")
      throw new Error(`${input.method} is a unary method. Use Send.`);
    // The one request of a server stream is sent as it starts.
    if (method.type === "server-streaming")
      first = encodeMessage(method.input, input.message);
  } catch (err) {
    client.close();
    throw new RelayError((err as Error).message);
  }

  const id = randomUUID();
  const encoder = new TextEncoder();
  let done = false;
  let cancel = () => {};
  let release = () => {};

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        const emit = (event: SocketEvent) => {
          if (!done)
            controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        };
        const finish = () => {
          if (done) return;
          done = true;
          release();
          controller.close();
        };
        const received = (bytes: Buffer) => {
          try {
            emit({
              type: "message",
              data: decodeMessage(method.output, bytes),
              binary: false,
              size: bytes.byteLength,
              at: now(),
            });
          } catch (err) {
            emit({ type: "error", error: (err as Error).message, at: now() });
          }
          if ((controller.desiredSize ?? 0) < 0) {
            emit({
              type: "error",
              error: "Closed: messages arrived faster than the page read them.",
              at: now(),
            });
            cancel();
          }
        };

        const open: Open = {};
        let call: grpc.ClientReadableStream<Buffer> | grpc.ClientUnaryCall;
        if (method.type === "server-streaming") {
          const reader = client.makeServerStreamRequest(
            method.path,
            same,
            same,
            first!,
            metadata,
          );
          reader.on("data", received);
          call = reader;
        } else {
          let writer:
            | grpc.ClientWritableStream<Buffer>
            | grpc.ClientDuplexStream<Buffer, Buffer>;
          if (method.type === "client-streaming") {
            writer = client.makeClientStreamRequest(
              method.path,
              same,
              same,
              metadata,
              (_error: grpc.ServiceError | null, value?: Buffer) => {
                if (value) received(value);
              },
            );
            call = writer as unknown as grpc.ClientUnaryCall;
          } else {
            const duplex = client.makeBidiStreamRequest(
              method.path,
              same,
              same,
              metadata,
            );
            duplex.on("data", received);
            writer = duplex;
            call = duplex;
          }
          let ended = false;
          open.write = (text) => {
            if (ended) throw new RelayError("Sending has finished.", 409);
            writer.write(encodeMessage(method.input, text));
          };
          open.end = () => {
            if (!ended) writer.end();
            ended = true;
          };
        }

        cancel = () => call.cancel();
        // The status says the same, and says it last.
        (call as EventEmitter).on("error", () => {});
        call.on("status", (status: grpc.StatusObject) => {
          const name = grpc.status[status.code];
          if (status.code !== grpc.status.OK)
            emit({
              type: "error",
              error: `${name}: ${status.details}`,
              at: now(),
            });
          emit({ type: "close", code: status.code, reason: name, at: now() });
          finish();
        });

        const leave = () => {
          cancel();
          finish();
        };
        release = () => {
          streams().delete(id);
          signal.removeEventListener("abort", leave);
          client.close();
        };
        streams().set(id, open);
        if (signal.aborted) return leave();
        signal.addEventListener("abort", leave);
        emit({ type: "open", id, protocol: "", at: now() });
      },
      cancel() {
        done = true;
        cancel();
        release();
      },
    },
    new ByteLengthQueuingStrategy({ highWaterMark: MAX_QUEUED_BYTES }),
  );
}

function openOne(id: string): Open {
  const stream = streams().get(id);
  if (!stream) throw new RelayError("This call has ended.", 409);
  return stream;
}

export function sendStreamMessage(id: string, message: string): void {
  const stream = openOne(id);
  if (!stream.write)
    throw new RelayError("This method takes no more messages.", 409);
  try {
    stream.write(message);
  } catch (err) {
    throw err instanceof RelayError
      ? err
      : new RelayError((err as Error).message);
  }
}

/** Say that no more messages are coming. */
export function finishStream(id: string): void {
  openOne(id).end?.();
}
