import { createHash } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type {
  OAuth1Auth,
  ProxyError,
  ProxyRequest,
  ProxyResponse,
} from "@/lib/types";
import {
  oauth1Sign,
  ntlmv2Responses,
  ntowfv2,
  type NtlmChallenge,
} from "@/lib/serverAuthExtra";
import { readLimited } from "@/lib/execute";
import { POST } from "./route";

let server: http.Server;
let base: string;

beforeAll(async () => {
  server = http.createServer((req, res) => {
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      if (req.url === "/binary") {
        res.setHeader("Content-Type", "image/png");
        res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        return;
      }
      const redirect = (status: number, location: string) => {
        res.statusCode = status;
        res.setHeader("Location", location);
        res.end();
      };
      if (req.url === "/login") {
        res.setHeader("Set-Cookie", "session=s1; Path=/; HttpOnly");
        return redirect(302, "/echo");
      }
      if (req.url === "/session-then-logout") {
        res.setHeader("Set-Cookie", ["session=s1; Path=/", "keep=1; Path=/"]);
        return redirect(302, "/logout");
      }
      if (req.url === "/logout") {
        res.setHeader(
          "Set-Cookie",
          "session=deleted; Path=/; Max-Age=0; Expires=Wed, 01 Jan 2099 00:00:00 GMT",
        );
        return redirect(302, "/echo");
      }
      if (req.url === "/loop") return redirect(302, "/loop");
      if (req.url === "/see-other") return redirect(303, "/echo");
      if (req.url === "/temporary") return redirect(307, "/echo");
      if (req.url === "/elsewhere")
        return redirect(302, base.replace("127.0.0.1", "localhost") + "/echo");
      if (req.url === "/big") {
        res.setHeader("Content-Type", "text/plain");
        res.setHeader("Content-Length", "3000");
        res.write("a".repeat(1000));
        res.write("b".repeat(1000));
        res.end("c".repeat(1000));
        return;
      }
      if (req.url === "/slow") {
        setTimeout(() => res.end("late"), 500);
        return;
      }
      res.statusCode = req.url === "/missing" ? 404 : 200;
      res.setHeader("Set-Cookie", ["sid=abc; HttpOnly", "b=2; Secure"]);
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({ method: req.method, headers: req.headers, body }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(() => new Promise<void>((r) => server.close(() => r())));

async function call(input: Partial<ProxyRequest> | string) {
  const res = await POST(
    new Request("http://localhost/api/proxy", {
      method: "POST",
      body:
        typeof input === "string"
          ? input
          : JSON.stringify({ headers: [], ...input }),
    }),
  );
  return {
    status: res.status,
    json: (await res.json()) as Omit<ProxyResponse, "ok"> &
      Omit<ProxyError, "ok"> & { ok: boolean },
  };
}

describe("POST /api/proxy", () => {
  it("forwards method, headers and body and reports timing and size", async () => {
    const { status, json } = await call({
      method: "PUT",
      url: `${base}/echo`,
      headers: [
        ["X-Test", "yes"],
        ["Host", "ignored.example"],
      ],
      body: { type: "text", text: "hello" },
    });
    expect(status).toBe(200);
    expect(json.ok).toBe(true);
    expect(json.status).toBe(200);
    const echoed = JSON.parse(json.body);
    expect(echoed.method).toBe("PUT");
    expect(echoed.body).toBe("hello");
    expect(echoed.headers["x-test"]).toBe("yes");
    expect(echoed.headers.host).not.toBe("ignored.example");
    expect(json.sizeBytes).toBe(Buffer.byteLength(json.body));
    expect(json.timeMs).toBeGreaterThanOrEqual(0);
  });

  it("parses Set-Cookie headers", async () => {
    const { json } = await call({ method: "GET", url: `${base}/` });
    expect(json.cookies.map((c) => c.name)).toEqual(["sid", "b"]);
    expect(json.cookies[0].httpOnly).toBe(true);
    expect(json.cookies[1].secure).toBe(true);
  });

  it("passes through error statuses", async () => {
    const { status, json } = await call({
      method: "GET",
      url: `${base}/missing`,
    });
    expect(status).toBe(200);
    expect(json.status).toBe(404);
  });

  it("encodes urlencoded and form-data bodies", async () => {
    const url = await call({
      method: "POST",
      url: `${base}/`,
      body: { type: "urlencoded", fields: [["a", "b c"]] },
    });
    expect(JSON.parse(url.json.body).body).toBe("a=b+c");

    const form = await call({
      method: "POST",
      url: `${base}/`,
      headers: [["Content-Type", "text/plain"]],
      body: { type: "form-data", fields: [["field", "value"]] },
    });
    const echoed = JSON.parse(form.json.body);
    expect(echoed.headers["content-type"]).toMatch(
      /^multipart\/form-data; boundary=/,
    );
    expect(echoed.body).toContain('name="field"');
  });

  it("sends file fields and binary bodies (#27)", async () => {
    const file = {
      name: "avatar",
      filename: "a.txt",
      contentType: "text/plain",
      fileId: "f1",
      base64: Buffer.from("hello file").toString("base64"),
    };
    const form = await call({
      method: "POST",
      url: `${base}/`,
      body: { type: "form-data", fields: [["n", "1"]], files: [file] },
    });
    const sent = JSON.parse(form.json.body).body as string;
    expect(sent).toContain('name="avatar"; filename="a.txt"');
    expect(sent).toContain("Content-Type: text/plain");
    expect(sent).toContain("hello file");

    const bin = await call({
      method: "PUT",
      url: `${base}/`,
      headers: [["Content-Type", "text/plain"]],
      body: { type: "binary", file: { ...file, name: "" } },
    });
    expect(JSON.parse(bin.json.body).body).toBe("hello file");

    const missing = await call({
      method: "PUT",
      url: `${base}/`,
      body: { type: "binary", file: { ...file, base64: undefined } },
    });
    expect(missing.status).toBe(400);
    expect((missing.json as ProxyError).error).toMatch(/file was not sent/);
  });

  it("ignores a body on GET", async () => {
    const { json } = await call({
      method: "GET",
      url: `${base}/`,
      body: { type: "text", text: "nope" },
    });
    expect(JSON.parse(json.body).body).toBe("");
  });

  it("returns binary bodies as base64", async () => {
    const { json } = await call({ method: "GET", url: `${base}/binary` });
    expect(json.bodyEncoding).toBe("base64");
    expect(Buffer.from(json.body, "base64")).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );
  });

  it("times out slow upstreams", async () => {
    const { status, json } = await call({
      method: "GET",
      url: `${base}/slow`,
      timeoutMs: 50,
    });
    expect(status).toBe(502);
    expect(json.error).toMatch(/timed out/);
  });

  it("stops the upstream request when the browser cancels", async () => {
    const controller = new AbortController();
    const pending = POST(
      new Request("http://localhost/api/proxy", {
        method: "POST",
        body: JSON.stringify({
          method: "GET",
          url: `${base}/slow`,
          headers: [],
        }),
        signal: controller.signal,
      }),
    );
    setTimeout(() => controller.abort(), 20);
    const res = await pending;
    const json = (await res.json()) as ProxyError;
    expect(res.status).toBe(502);
    expect(json.error).toMatch(/cancelled/);
    expect(json.timeMs).toBeLessThan(400);
  });

  it("cuts bodies at ECHOYARD_MAX_RESPONSE_MB and says so (#33)", async () => {
    process.env.ECHOYARD_MAX_RESPONSE_MB = String(1500 / 1024 / 1024);
    try {
      const { json } = await call({ method: "GET", url: `${base}/big` });
      const ok = json as ProxyResponse;
      expect(ok.sizeBytes).toBe(1500);
      expect(ok.body).toBe("a".repeat(1000) + "b".repeat(500));
      expect(ok.truncated).toEqual({ limitBytes: 1500, contentLength: 3000 });
    } finally {
      delete process.env.ECHOYARD_MAX_RESPONSE_MB;
    }
    const { json } = await call({ method: "GET", url: `${base}/big` });
    expect((json as ProxyResponse).sizeBytes).toBe(3000);
    expect((json as ProxyResponse).truncated).toBeUndefined();
  });

  it("reads a body up to a limit and cancels the rest", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        c.enqueue(new Uint8Array(400).fill(1));
      },
      cancel() {
        cancelled = true;
      },
    });
    const read = await readLimited(new Response(stream), 1000);
    expect(read.bytes.byteLength).toBe(1000);
    expect(read.truncated).toBe(true);
    expect(cancelled).toBe(true);
    expect(await readLimited(new Response(null), 10)).toEqual({
      bytes: new Uint8Array(0),
      truncated: false,
    });
  });

  it.each([
    ["invalid JSON", "{not json", /expected a JSON body/],
    [
      "bad method",
      { method: "TRACE" as never, url: "http://x.test" },
      /Unsupported method/,
    ],
    ["bad URL", { method: "GET" as const, url: "not a url" }, /Invalid URL/],
    [
      "non-http scheme",
      { method: "GET" as const, url: "file:///etc/passwd" },
      /Only http/,
    ],
  ])("rejects %s with 400", async (_name, input, message) => {
    const { status, json } = await call(input);
    expect(status).toBe(400);
    expect(json.ok).toBe(false);
    expect(json.error).toMatch(message);
  });

  it("reports unreachable hosts with 502", async () => {
    const { status, json } = await call({
      method: "GET",
      url: "http://127.0.0.1:1/",
    });
    expect(status).toBe(502);
    expect(json.error).toMatch(/Could not reach/);
  });

  describe("redirects (#16)", () => {
    it("follows them, keeping each hop's cookies and sending them on", async () => {
      const { json } = await call({ method: "GET", url: `${base}/login` });
      expect(json.status).toBe(200);
      expect(json.url).toBe(`${base}/echo`);
      expect(json.redirects).toEqual([
        expect.objectContaining({
          status: 302,
          url: `${base}/login`,
          location: `${base}/echo`,
        }),
      ]);
      expect(json.cookies.map((c) => c.name)).toEqual(["session", "sid", "b"]);
      expect(JSON.parse(json.body).headers.cookie).toBe("session=s1");
    });

    it("does not send a cookie deleted by a redirect", async () => {
      const { json } = await call({
        method: "GET",
        url: `${base}/session-then-logout`,
      });
      expect(json.status).toBe(200);
      expect(JSON.parse(json.body).headers.cookie).toBe("keep=1");
      expect(json.redirects?.[1].cookies[0]).toMatchObject({
        name: "session",
        expires: "Thu, 01 Jan 1970 00:00:00 GMT",
      });
    });

    it("does not fall back to the original Cookie header after a redirect deletes it", async () => {
      const { json } = await call({
        method: "GET",
        url: `${base}/logout`,
        headers: [["Cookie", "session=original; theme=dark"]],
      });
      expect(json.status).toBe(200);
      expect(JSON.parse(json.body).headers.cookie).toBe("theme=dark");
    });

    it("shows the 3xx response itself when following is off", async () => {
      const { json } = await call({
        method: "GET",
        url: `${base}/login`,
        followRedirects: false,
      });
      expect(json.status).toBe(302);
      expect(json.headers).toContainEqual(["location", "/echo"]);
      expect(json.cookies.map((c) => c.name)).toEqual(["session"]);
      expect(json.redirects).toBeUndefined();
    });

    it("turns a POST into a GET after 303 but repeats it after 307", async () => {
      const post = {
        method: "POST" as const,
        headers: [["Content-Type", "text/plain"]] as [string, string][],
        body: { type: "text" as const, text: "hi" },
      };
      const seeOther = await call({ ...post, url: `${base}/see-other` });
      expect(JSON.parse(seeOther.json.body)).toMatchObject({
        method: "GET",
        body: "",
      });
      const temporary = await call({ ...post, url: `${base}/temporary` });
      expect(JSON.parse(temporary.json.body)).toMatchObject({
        method: "POST",
        body: "hi",
      });
    });

    it("drops Authorization when redirected to another origin", async () => {
      const { json } = await call({
        method: "GET",
        url: `${base}/elsewhere`,
        headers: [["Authorization", "Bearer secret"]],
      });
      expect(json.status).toBe(200);
      expect(JSON.parse(json.body).headers.authorization).toBeUndefined();
    });

    it("drops the Cookie and API key headers on another origin (but keeps them on the same one)", async () => {
      const headers: [string, string][] = [
        ["Cookie", "session=secret"],
        ["X-Api-Key", "k1"],
        ["X-Other", "kept"],
      ];
      const away = await call({
        method: "GET",
        url: `${base}/elsewhere`,
        headers,
        credentialHeaders: ["X-Api-Key", "not a header"],
      });
      const sent = JSON.parse(away.json.body).headers;
      expect(sent.cookie).toBeUndefined();
      expect(sent["x-api-key"]).toBeUndefined();
      expect(sent["x-other"]).toBe("kept");

      const home = await call({
        method: "GET",
        url: `${base}/see-other`,
        headers,
        credentialHeaders: ["X-Api-Key"],
      });
      const kept = JSON.parse(home.json.body).headers;
      expect(kept.cookie).toBe("session=secret");
      expect(kept["x-api-key"]).toBe("k1");
    });

    it("stops after too many redirects", async () => {
      const { status, json } = await call({
        method: "GET",
        url: `${base}/loop`,
      });
      expect(status).toBe(502);
      expect(json.error).toMatch(/Too many redirects/);
    });
  });
});

describe("Digest and AWS auth (#53)", () => {
  const md5 = (s: string) => createHash("md5").update(s).digest("hex");
  let authServer: http.Server;
  let at: string;
  const seen: { auth?: string; body: string }[] = [];

  beforeAll(async () => {
    authServer = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const auth = req.headers.authorization;
        seen.push({ auth, body });
        if (req.url === "/away") {
          res.statusCode = 302;
          res.setHeader(
            "Location",
            at.replace("127.0.0.1", "localhost") + "/x",
          );
          return res.end();
        }
        if (req.url!.startsWith("/digest")) {
          const p = Object.fromEntries(
            [...(auth ?? "").matchAll(/(\w+)="?([^",]*)"?/g)].map((m) => [
              m[1],
              m[2],
            ]),
          );
          const ha1 = md5("ada:r:pw");
          const ha2 = md5(`${req.method}:${req.url}`);
          const good = md5(`${ha1}:n1:${p.nc}:${p.cnonce}:auth:${ha2}`);
          const logout = req.url === "/digest-logout";
          const expectedCookie = logout ? undefined : "nonce=n1";
          if (p.response !== good || req.headers.cookie !== expectedCookie) {
            res.statusCode = 401;
            res.setHeader(
              "Set-Cookie",
              logout ? "session=gone; Max-Age=0" : "nonce=n1",
            );
            res.setHeader(
              "WWW-Authenticate",
              'Digest realm="r", nonce="n1", qop="auth"',
            );
            return res.end("who are you?");
          }
        }
        res.setHeader("Content-Type", "application/json");
        res.end(JSON.stringify({ headers: req.headers, body }));
      });
    });
    await new Promise<void>((r) => authServer.listen(0, r));
    at = `http://127.0.0.1:${(authServer.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => void authServer.close(() => r())));
  beforeEach(() => void (seen.length = 0));

  const digest = (password: string) =>
    ({ type: "digest", username: "ada", password }) as const;
  const aws = {
    type: "awsv4",
    accessKey: "AK",
    secretKey: "SK",
    sessionToken: "ST",
    region: "eu-west-1",
    service: "execute-api",
  } as const;

  it("answers a Digest challenge and sends the body again", async () => {
    const { json } = await call({
      method: "POST",
      url: `${at}/digest?a=1`,
      body: { type: "text", text: "hello" },
      auth: digest("pw"),
    });
    expect(json.status).toBe(200);
    expect(seen.map((s) => [!!s.auth, s.body])).toEqual([
      [false, "hello"],
      [true, "hello"],
    ]);
    expect(json.cookies.map((c) => c.name)).toEqual(["nonce"]);
  });

  it("removes the Cookie header when the Digest challenge deletes its last cookie", async () => {
    const { json } = await call({
      method: "GET",
      url: `${at}/digest-logout`,
      headers: [["Cookie", "session=old"]],
      auth: digest("pw"),
    });
    expect(json.status).toBe(200);
    expect(JSON.parse(json.body).headers.cookie).toBeUndefined();
    expect(seen).toHaveLength(2);
  });

  it("shows the 401 after one try when the password is wrong", async () => {
    const { json } = await call({
      method: "GET",
      url: `${at}/digest`,
      auth: digest("nope"),
    });
    expect(json.status).toBe(401);
    expect(seen).toHaveLength(2);
  });

  it("signs for AWS, including a form-data body", async () => {
    const { json } = await call({
      method: "POST",
      url: `${at}/aws`,
      body: { type: "form-data", fields: [["k", "v"]] },
      auth: aws,
    });
    const { headers, body } = JSON.parse(json.body);
    expect(headers.authorization).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AK\/\d{8}\/eu-west-1\/execute-api\/aws4_request, SignedHeaders=content-type;host;x-amz-date;x-amz-security-token, /,
    );
    expect(headers["x-amz-security-token"]).toBe("ST");
    // The boundary that was signed is the one in the body that arrived.
    expect(body).toContain(headers["content-type"].split("boundary=")[1]);
  });

  it("doesn't send AWS or Digest credentials to another origin", async () => {
    for (const auth of [aws, digest("pw")]) {
      const { json } = await call({ method: "GET", url: `${at}/away`, auth });
      const { headers } = JSON.parse(json.body);
      expect(headers.authorization).toBeUndefined();
      expect(headers["x-amz-security-token"]).toBeUndefined();
      expect(headers["x-amz-date"]).toBeUndefined();
    }
  });

  it("asks for an AWS service name", async () => {
    const { json } = await call({
      method: "GET",
      url: `${at}/aws`,
      auth: { ...aws, service: " " },
    });
    expect(json.error).toContain("service name");
    expect(seen).toHaveLength(0);
  });
});

describe("OAuth 1.0 and NTLM auth (#142)", () => {
  let authServer: http.Server;
  let at: string;
  /** The NTLM challenge sent on each socket, to check the third message. */
  const challenges = new WeakMap<object, NtlmChallenge>();
  const sockets = new Set<object>();
  const key = ntowfv2("ann", "pw", "CORP");

  const type2 = (challenge: NtlmChallenge) => {
    const msg = Buffer.alloc(48 + challenge.targetInfo.length);
    msg.write("NTLMSSP\0", 0, "latin1");
    msg.writeUInt32LE(2, 8);
    msg.writeUInt32LE(challenge.flags, 20);
    challenge.serverChallenge.copy(msg, 24);
    msg.writeUInt16LE(challenge.targetInfo.length, 40);
    msg.writeUInt16LE(challenge.targetInfo.length, 42);
    msg.writeUInt32LE(48, 44);
    challenge.targetInfo.copy(msg, 48);
    return msg.toString("base64");
  };

  /** Whether an AUTHENTICATE message proves the password. */
  const ntlmValid = (header: string, challenge: NtlmChallenge) => {
    const msg = Buffer.from(header.slice(5), "base64");
    if (msg.readUInt32LE(8) !== 3) return false;
    const len = msg.readUInt16LE(20);
    const off = msg.readUInt32LE(24);
    const nt = msg.subarray(off, off + len);
    const blob = nt.subarray(16);
    const expected = ntlmv2Responses(
      key,
      challenge,
      blob.subarray(16, 24),
      blob.subarray(8, 16),
    ).nt;
    return nt.equals(expected);
  };

  const consumer: OAuth1Auth = {
    type: "oauth1",
    consumerKey: "ck",
    consumerSecret: "cs",
    token: "tk",
    tokenSecret: "ts",
    signatureMethod: "HMAC-SHA1",
    callback: "",
    verifier: "",
    realm: "",
    addTo: "header",
  };

  beforeAll(async () => {
    authServer = http.createServer((req, res) => {
      let body = "";
      req.on("data", (c) => (body += c));
      req.on("end", () => {
        const auth = req.headers.authorization ?? "";
        const url = new URL(req.url!, at);
        if (url.pathname === "/ntlm") {
          sockets.add(req.socket);
          if (
            /^NTLM /.test(auth) &&
            Buffer.from(auth.slice(5), "base64").readUInt32LE(8) === 1
          ) {
            const challenge: NtlmChallenge = {
              serverChallenge: Buffer.from("0123456789abcdef", "hex"),
              flags: 0xe2888215,
              targetInfo: Buffer.from("0000000000000000", "hex").subarray(0, 4),
            };
            challenges.set(req.socket, challenge);
            res.statusCode = 401;
            res.setHeader("WWW-Authenticate", `NTLM ${type2(challenge)}`);
            return res.end("step 2");
          }
          const challenge = challenges.get(req.socket);
          if (
            !challenge ||
            !/^NTLM /.test(auth) ||
            !ntlmValid(auth, challenge)
          ) {
            res.statusCode = 401;
            res.setHeader("WWW-Authenticate", "NTLM");
            return res.end("denied");
          }
          return res.end(JSON.stringify({ body }));
        }
        if (url.pathname === "/oauth1") {
          // Re-sign what arrived with the same nonce and timestamp.
          const query = new URL(url);
          const params = new Map([
            ...auth
              .replace(/^OAuth /, "")
              .split(", ")
              .map((pair) => {
                const at = pair.indexOf("=");
                const value = pair.slice(at + 1).replace(/^"|"$/g, "");
                return [pair.slice(0, at), decodeURIComponent(value)] as const;
              })
              .filter(([k]) => k.startsWith("oauth_")),
            ...[...url.searchParams].filter(([k]) => k.startsWith("oauth_")),
          ]);
          for (const k of [...query.searchParams.keys()])
            if (k.startsWith("oauth_")) query.searchParams.delete(k);
          const form = req.headers["content-type"]?.startsWith(
            "application/x-www-form-urlencoded",
          )
            ? [...new URLSearchParams(body)]
            : [];
          const again = oauth1Sign(
            {
              ...consumer,
              signatureMethod: params.get(
                "oauth_signature_method",
              ) as OAuth1Auth["signatureMethod"],
            },
            req.method!,
            new URL(query.href.replace(/\?$/, "")),
            form,
            params.get("oauth_nonce"),
            params.get("oauth_timestamp"),
          );
          const expected = again.header
            ? decodeURIComponent(
                /oauth_signature="([^"]*)"/.exec(again.header)![1],
              )
            : undefined;
          const ok = params.get("oauth_signature") === expected;
          res.statusCode = ok ? 200 : 401;
          return res.end(JSON.stringify({ ok, auth, query: url.search }));
        }
        res.end("?");
      });
    });
    await new Promise<void>((r) => authServer.listen(0, r));
    at = `http://127.0.0.1:${(authServer.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((r) => void authServer.close(() => r())));
  beforeEach(() => sockets.clear());

  const ntlm = (password: string) =>
    ({
      type: "ntlm",
      username: "CORP\\ann",
      password,
      domain: "",
      workstation: "",
    }) as const;

  it("runs the NTLM handshake on one connection and sends the body", async () => {
    const { json } = await call({
      method: "POST",
      url: `${at}/ntlm`,
      body: { type: "text", text: "hello" },
      auth: ntlm("pw"),
    });
    expect(json.status).toBe(200);
    expect(JSON.parse(json.body)).toEqual({ body: "hello" });
    expect(sockets.size).toBe(1);
  });

  it("shows the 401 when the NTLM password is wrong", async () => {
    const { json } = await call({
      method: "GET",
      url: `${at}/ntlm`,
      auth: ntlm("nope"),
    });
    expect(json.status).toBe(401);
  });

  it("signs OAuth 1.0 in the header, covering a form body", async () => {
    const { json } = await call({
      method: "POST",
      url: `${at}/oauth1?b=2&a=1`,
      body: { type: "urlencoded", fields: [["status", "hi there!"]] },
      auth: consumer,
    });
    expect(json.status).toBe(200);
    expect(JSON.parse(json.body).auth).toMatch(
      /^OAuth oauth_consumer_key="ck"/,
    );
  });

  it("signs OAuth 1.0 in the query when asked", async () => {
    const { json } = await call({
      method: "GET",
      url: `${at}/oauth1?a=1`,
      auth: { ...consumer, addTo: "query", signatureMethod: "HMAC-SHA256" },
    });
    const sent = JSON.parse(json.body);
    expect(sent.ok).toBe(true);
    expect(sent.auth).toBe("");
    expect(sent.query).toMatch(/^\?a=1&oauth_consumer_key=ck&/);
  });
});
