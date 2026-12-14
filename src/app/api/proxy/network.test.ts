import { readFileSync } from "node:fs";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import net, { type AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import type { TLSSocket } from "node:tls";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import type { ProxyRequest } from "@/lib/types";
import { POST } from "./route";

const tlsDir = path.join(process.cwd(), "src/lib/__fixtures__/tls");
const fixture = (name: string) => path.join(tlsDir, name);
const pem = (name: string) => readFileSync(fixture(name));

const listen = async (server: net.Server) => {
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  return (server.address() as AddressInfo).port;
};

/** Echoes, and says which client certificate came with the request. */
const echo: http.RequestListener = (req, res) => {
  let body = "";
  req.on("data", (c) => (body += c));
  req.on("end", () => {
    const client = (req.socket as TLSSocket).getPeerCertificate?.();
    res.setHeader("Content-Type", "application/json");
    res.end(
      JSON.stringify({
        url: req.url,
        client: client?.subject?.CN ?? null,
        type: req.headers["content-type"] ?? null,
        body,
      }),
    );
  });
};

/** What the forward proxy was asked, and with which login. */
let proxied: { line: string; auth?: string }[] = [];

const forward = http.createServer((req, res) => {
  const auth = req.headers["proxy-authorization"];
  proxied.push({ line: `${req.method} ${req.url}`, auth });
  if (req.url?.includes("needs-login") && !auth) {
    res.statusCode = 407;
    return res.end();
  }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ via: "proxy", url: req.url }));
});
forward.on("connect", (req, client, head) => {
  proxied.push({
    line: `CONNECT ${req.url}`,
    auth: req.headers["proxy-authorization"],
  });
  const [, port] = req.url!.split(":");
  const upstream = net.connect(Number(port), "127.0.0.1", () => {
    client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    upstream.write(head);
    upstream.pipe(client).pipe(upstream);
  });
  upstream.on("error", () => client.destroy());
  client.on("error", () => upstream.destroy());
});

const tlsOptions = { key: pem("server.key"), cert: pem("server.crt") };
const secure = https.createServer(tlsOptions, echo);
const mutual = https.createServer(
  { ...tlsOptions, requestCert: true, ca: pem("ca.crt") },
  echo,
);

let securePort: number;
let mutualPort: number;
let proxyPort: number;
let dir: string;

beforeAll(async () => {
  securePort = await listen(secure);
  mutualPort = await listen(mutual);
  proxyPort = await listen(forward);
});
afterAll(() => {
  for (const s of [secure, mutual, forward]) {
    s.closeAllConnections();
    s.close();
  }
});
beforeEach(async () => {
  proxied = [];
  dir = await mkdtemp(path.join(os.tmpdir(), "echoyard-network-"));
  process.env.ECHOYARD_DATA_DIR = dir;
});
afterEach(async () => {
  delete process.env.ECHOYARD_DATA_DIR;
  await rm(dir, { recursive: true, force: true });
});

const settings = (value: object) =>
  writeFile(path.join(dir, "settings.json"), JSON.stringify(value));

async function send(input: Partial<ProxyRequest>) {
  const res = await POST(
    new Request("http://localhost/api/proxy", {
      method: "POST",
      body: JSON.stringify({ method: "GET", headers: [], ...input }),
    }),
  );
  const json = await res.json();
  return { ...json, echoed: json.ok ? JSON.parse(json.body) : undefined };
}

const secureUrl = () => `https://127.0.0.1:${securePort}/`;
const mutualUrl = () => `https://localhost:${mutualPort}/`;

const pemCert = (host: string, extra: object = {}) => ({
  id: "c",
  host,
  type: "pem",
  certFile: fixture("client.crt"),
  keyFile: fixture("client.key"),
  ...extra,
});

describe("TLS settings (#59)", () => {
  it("rejects an unknown authority until the CA file is set", async () => {
    const before = await send({ url: secureUrl() });
    expect(before).toMatchObject({ ok: false });
    expect(before.error).toMatch(/certificate|UNABLE_TO_VERIFY/i);

    await settings({ caFile: fixture("ca.crt") });
    const after = await send({ url: secureUrl() });
    expect(after).toMatchObject({ ok: true, status: 200 });
    expect(after.insecure).toBeUndefined();
  });

  it("skips the check only when the request asks, and says so", async () => {
    const res = await send({ url: secureUrl(), insecure: true });
    expect(res).toMatchObject({ ok: true, status: 200, insecure: true });
    // Nothing is remembered for the next request.
    expect((await send({ url: secureUrl() })).ok).toBe(false);
  });

  it("presents a PEM client certificate, only to its host", async () => {
    await settings({
      caFile: fixture("ca.crt"),
      clientCerts: [pemCert(`localhost:${mutualPort}`)],
    });
    expect((await send({ url: mutualUrl() })).echoed.client).toBe("client");
    const other = await send({ url: `https://127.0.0.1:${mutualPort}/` });
    expect(other.ok).toBe(false);
  });

  it("reads a PFX or an encrypted key with its passphrase", async () => {
    for (const cert of [
      pemCert("localhost", {
        type: "pfx",
        pfxFile: fixture("client.pfx"),
        passphrase: "test-only",
      }),
      pemCert("localhost", {
        keyFile: fixture("client-encrypted.key"),
        passphrase: "test-only",
      }),
    ]) {
      await settings({ caFile: fixture("ca.crt"), clientCerts: [cert] });
      expect((await send({ url: mutualUrl() })).echoed.client).toBe("client");
    }
  });

  it("sends bodies of each kind over such a connection", async () => {
    await settings({ caFile: fixture("ca.crt") });
    const post = (body: ProxyRequest["body"]) =>
      send({ method: "POST", url: secureUrl(), body });
    const form = await post({ type: "form-data", fields: [["a", "1"]] });
    expect(form.echoed.type).toContain("multipart/form-data; boundary=");
    expect(form.echoed.body).toContain('name="a"');
    expect((await post({ type: "text", text: "héllo" })).echoed.body).toBe(
      "héllo",
    );
    expect(
      (await post({ type: "urlencoded", fields: [["q", "a b"]] })).echoed.body,
    ).toBe("q=a+b");
  });

  it("names a file it can't read, and won't send with damaged settings", async () => {
    await settings({
      clientCerts: [pemCert("localhost", { certFile: "/no/such.crt" })],
    });
    expect((await send({ url: mutualUrl() })).error).toBe(
      'Couldn\'t read the client certificate file "/no/such.crt" (ENOENT). Check the network settings.',
    );
    await writeFile(path.join(dir, "settings.json"), "{oops");
    expect((await send({ url: secureUrl() })).error).toContain(
      "Couldn't read the network settings",
    );
  });
});

describe("proxy settings (#59)", () => {
  const through = (extra: object = {}) =>
    settings({
      caFile: fixture("ca.crt"),
      proxy: {
        mode: "custom",
        url: `http://127.0.0.1:${proxyPort}`,
        noProxy: "",
        ...extra,
      },
    });

  it("sends plain HTTP to the proxy, with its login", async () => {
    await through({ username: "ada", password: "pw" });
    const res = await send({ url: "http://api.invalid/needs-login" });
    expect(res.echoed).toEqual({
      via: "proxy",
      url: "http://api.invalid/needs-login",
    });
    expect(proxied).toEqual([
      {
        line: "GET http://api.invalid/needs-login",
        auth: `Basic ${Buffer.from("ada:pw").toString("base64")}`,
      },
    ]);
  });

  it("reports a proxy that wants a login, for HTTP and HTTPS", async () => {
    await through();
    const plain = await send({ url: "http://api.invalid/needs-login" });
    expect(plain.error).toContain("The proxy asked for a login (407)");

    const refusing = http.createServer();
    refusing.on("connect", (_req, socket) =>
      socket.end("HTTP/1.1 407 Proxy Authentication Required\r\n\r\n"),
    );
    const port = await listen(refusing);
    await through({ url: `http://127.0.0.1:${port}` });
    const tunnelled = await send({ url: "https://api.invalid/" });
    refusing.close();
    expect(tunnelled.error).toContain("The proxy asked for a login (407)");
  });

  it("tunnels HTTPS, client certificate included", async () => {
    await settings({
      caFile: fixture("ca.crt"),
      proxy: {
        mode: "custom",
        url: `http://127.0.0.1:${proxyPort}`,
        noProxy: "",
      },
      clientCerts: [pemCert("localhost")],
    });
    const res = await send({ url: mutualUrl() });
    expect(res.echoed.client).toBe("client");
    expect(proxied.map((p) => p.line)).toEqual([
      `CONNECT localhost:${mutualPort}`,
    ]);
  });

  it("goes direct for the no-proxy list, and says when a proxy failed", async () => {
    await through({ noProxy: "127.0.0.1" });
    expect((await send({ url: secureUrl() })).ok).toBe(true);
    expect(proxied).toEqual([]);

    await settings({
      proxy: { mode: "custom", url: "http://127.0.0.1:1", noProxy: "" },
    });
    expect((await send({ url: "http://api.invalid/" })).error).toContain(
      "(through the proxy 127.0.0.1:1)",
    );
  });
});
