import http from "node:http";
import net, { type AddressInfo } from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as grpc from "@grpc/grpc-js";
import * as protoLoader from "@grpc/proto-loader";
import { ReflectionService } from "@grpc/reflection";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultSettings } from "../networkSettings";
import type { SocketEvent } from "../socketTypes";
import type { ProxyResponse } from "../types";
import {
  callUnary,
  describeGrpc,
  finishStream,
  openStream,
  parseTarget,
  sendStreamMessage,
} from "./call";
import type { GrpcCall } from "./types";

const fixtures = path.join(process.cwd(), "src/lib/__fixtures__");
const PROTO = path.join(fixtures, "grpc/greeter.proto");
const tlsFile = (name: string) =>
  readFileSync(path.join(fixtures, "tls", name));

const definition = protoLoader.loadSync(PROTO, {
  keepCase: true,
  longs: String,
  enums: String,
  defaults: true,
});
const loaded = grpc.loadPackageDefinition(definition) as unknown as {
  greet: { Greeter: grpc.ServiceClientConstructor };
};

interface Hello {
  name: string;
  big: string;
  tags: Record<string, number>;
}

const handlers: grpc.UntypedServiceImplementation = {
  SayHello(
    call: grpc.ServerUnaryCall<Hello, unknown>,
    reply: grpc.sendUnaryData<unknown>,
  ) {
    const { name, big, tags } = call.request;
    if (name === "nobody")
      return reply({ code: grpc.status.NOT_FOUND, details: "No such person" });
    const metadata = new grpc.Metadata();
    metadata.set("x-seen", String(call.metadata.get("x-token")[0] ?? ""));
    call.sendMetadata(metadata);
    reply(null, { message: `Hello ${name}`, big, tags });
  },
  Count(call: grpc.ServerWritableStream<Hello, unknown>) {
    for (const n of [1, 2, 3]) call.write({ message: `${n}` });
    call.end();
  },
  Collect(
    call: grpc.ServerReadableStream<Hello, unknown>,
    reply: grpc.sendUnaryData<unknown>,
  ) {
    const names: string[] = [];
    call.on("data", (m: Hello) => names.push(m.name));
    call.on("end", () => reply(null, { message: names.join(",") }));
  },
  Chat(call: grpc.ServerDuplexStream<Hello, unknown>) {
    call.on("data", (m: Hello) => call.write({ message: `re: ${m.name}` }));
    call.on("end", () => call.end());
  },
};

function makeServer(reflect: boolean) {
  const server = new grpc.Server();
  server.addService(loaded.greet.Greeter.service, handlers);
  if (reflect) new ReflectionService(definition).addToServer(server);
  return server;
}

const bind = (server: grpc.Server, credentials: grpc.ServerCredentials) =>
  new Promise<number>((resolve, reject) =>
    server.bindAsync("127.0.0.1:0", credentials, (error, port) =>
      error ? reject(error) : resolve(port),
    ),
  );

const plain = makeServer(true);
const secure = makeServer(false);
let plainPort: number;
let securePort: number;

/** A forward proxy that only tunnels. */
const tunnels: string[] = [];
const proxy = http.createServer();
proxy.on("connect", (req, client, head) => {
  tunnels.push(`${req.url} ${req.headers["proxy-authorization"] ?? ""}`);
  const [, port] = req.url!.split(":");
  const upstream = net.connect(Number(port), "127.0.0.1", () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    upstream.write(head);
    upstream.pipe(client).pipe(upstream);
  });
  upstream.on("error", () => client.destroy());
  client.on("error", () => upstream.destroy());
});

beforeAll(async () => {
  plainPort = await bind(plain, grpc.ServerCredentials.createInsecure());
  securePort = await bind(
    secure,
    grpc.ServerCredentials.createSsl(null, [
      {
        private_key: tlsFile("server.key"),
        cert_chain: tlsFile("server.crt"),
      },
    ]),
  );
  await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
});
afterAll(() => {
  plain.forceShutdown();
  secure.forceShutdown();
  proxy.closeAllConnections();
  proxy.close();
});

const settings = defaultSettings();
const call = (patch: Partial<GrpcCall> = {}): GrpcCall => ({
  url: `127.0.0.1:${plainPort}`,
  protoFile: "",
  metadata: [],
  timeoutMs: 5000,
  service: "greet.Greeter",
  method: "SayHello",
  message: '{"name": "Ada"}',
  ...patch,
});

const unary = async (patch: Partial<GrpcCall> = {}, with_ = settings) =>
  (await callUnary(call(patch), with_)) as ProxyResponse & { error?: string };

describe("parseTarget", () => {
  it.each([
    ["localhost:50051", "localhost:50051", false],
    ["grpc://localhost:50051/", "localhost:50051", false],
    ["grpcs://api.example.com", "api.example.com", true],
  ])("reads %s", (text, host, isSecure) => {
    const target = parseTarget(text);
    expect([target.url.host, target.secure]).toEqual([host, isSecure]);
  });

  it("rejects paths and other schemes", () => {
    expect(() => parseTarget("grpc://host/path")).toThrow("host and port");
    expect(() => parseTarget("ws://host")).toThrow("grpc://");
  });
});

describe.each([
  ["reflection", ""],
  [".proto file", PROTO],
])("by %s", (_how, protoFile) => {
  it("lists services with a template for each method", async () => {
    const services = await describeGrpc(call({ protoFile }), settings);
    const greeter = services.find((s) => s.name === "greet.Greeter")!;
    expect(greeter.methods.map((m) => [m.name, m.type])).toEqual([
      ["SayHello", "unary"],
      ["Count", "server-streaming"],
      ["Collect", "client-streaming"],
      ["Chat", "bidi-streaming"],
    ]);
    expect(JSON.parse(greeter.methods[0].template)).toEqual({
      name: "",
      big: "0",
      tags: { key: 0 },
      mood: "NEUTRAL",
      friends: [{ name: "" }],
    });
  });

  it("makes a unary call with metadata, maps and big numbers", async () => {
    const r = await unary({
      protoFile,
      message:
        '{"name": "Ada", "big": 9007199254740993, "tags": {"a": 1}, "mood": "HAPPY"}',
      metadata: [["X-Token", "abc"]],
    });
    expect(r).toMatchObject({ ok: true, grpc: true, status: 0 });
    expect(r.statusText).toBe("OK");
    expect(r.headers).toContainEqual(["x-seen", "abc"]);
    expect(JSON.parse(r.body)).toEqual({
      message: "Hello Ada",
      big: "9007199254740993",
      tags: { a: 1 },
    });
  });
});

describe("unary errors", () => {
  it("shows the gRPC status of a refused call", async () => {
    const r = await unary({ message: '{"name": "nobody"}' });
    expect(r).toMatchObject({ status: 5, statusText: "NOT_FOUND" });
    expect(JSON.parse(r.body).message).toBe("No such person");
  });

  it.each([
    ['{"nmae": "x"}', 'has no field "nmae"'],
    ['{"name": 1}', '"name" should be a string'],
    ['{"big": "x"}', '"big" should be a whole number'],
    ['{"mood": "ANGRY"}', '"mood" should be one of NEUTRAL, HAPPY'],
    ['{"friends": {}}', '"friends" should be a list'],
    ["{", "isn't valid JSON"],
  ])("doesn't send %s", async (message, error) => {
    expect((await unary({ message })).error).toContain(error);
  });

  it("explains what is missing", async () => {
    expect((await unary({ service: "" })).error).toContain("Choose a service");
    expect((await unary({ method: "Nope" })).error).toContain("no method");
    expect((await unary({ url: "127.0.0.1:1" })).error).toBeTruthy();
    expect((await unary({ protoFile: "package.json" })).error).toContain(
      ".proto",
    );
  });

  it("asks for a .proto file when the server can't reflect", async () => {
    const r = await unary({
      url: `grpcs://localhost:${securePort}`,
      insecure: true,
    });
    expect(r.error).toContain("doesn't support reflection");
  });
});

describe("network settings", () => {
  const url = () => `grpcs://localhost:${securePort}`;

  it("checks the certificate unless told not to, or given the CA", async () => {
    expect((await unary({ url: url(), protoFile: PROTO })).ok).toBe(false);
    const skipped = await unary({
      url: url(),
      protoFile: PROTO,
      insecure: true,
    });
    expect(skipped.status).toBe(0);
    const trusted = await unary(
      { url: url(), protoFile: PROTO },
      { ...settings, caFile: path.join(fixtures, "tls/ca.crt") },
    );
    expect(trusted.status).toBe(0);
  });

  it("tunnels through the proxy with its login", async () => {
    const { port } = proxy.address() as AddressInfo;
    const r = await unary(
      {},
      {
        ...settings,
        proxy: {
          mode: "custom",
          url: `http://127.0.0.1:${port}`,
          username: "u",
          password: "p",
          noProxy: "",
        },
      },
    );
    expect(r.status).toBe(0);
    expect(tunnels.at(-1)).toBe(`127.0.0.1:${plainPort} Basic dTpw`);
  });
});

describe("streaming", () => {
  async function start(method: string, message = "{}") {
    const controller = new AbortController();
    const stream = await openStream(
      call({ method, message }),
      settings,
      controller.signal,
    );
    const reader = stream.getReader();
    const decoder = new TextDecoder();
    let pending = "";
    const next = async (): Promise<SocketEvent> => {
      for (;;) {
        const at = pending.indexOf("\n");
        if (at !== -1) {
          const line = pending.slice(0, at);
          pending = pending.slice(at + 1);
          return JSON.parse(line) as SocketEvent;
        }
        const { done, value } = await reader.read();
        if (done) throw new Error("ended");
        pending += decoder.decode(value, { stream: true });
      }
    };
    const open = await next();
    if (open.type !== "open") throw new Error("not open");
    return { id: open.id, next };
  }

  const text = (event: SocketEvent) =>
    event.type === "message" ? JSON.parse(event.data).message : event;

  it("reads a server stream to its status", async () => {
    const { next } = await start("Count");
    for (const n of ["1", "2", "3"]) expect(text(await next())).toBe(n);
    expect(await next()).toMatchObject({ type: "close", code: 0 });
  });

  it("sends a client stream, then gets one answer", async () => {
    const { id, next } = await start("Collect");
    sendStreamMessage(id, '{"name": "a"}');
    sendStreamMessage(id, '{"name": "b"}');
    expect(() => sendStreamMessage(id, '{"x": 1}')).toThrow("no field");
    finishStream(id);
    expect(text(await next())).toBe("a,b");
    expect(await next()).toMatchObject({ type: "close", code: 0 });
    expect(() => sendStreamMessage(id, "{}")).toThrow("ended");
  });

  it("goes both ways on a bidi stream", async () => {
    const { id, next } = await start("Chat");
    sendStreamMessage(id, '{"name": "hi"}');
    expect(text(await next())).toBe("re: hi");
    finishStream(id);
    expect(await next()).toMatchObject({ type: "close", code: 0 });
  });
});
