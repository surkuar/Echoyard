import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ProxyError, ProxyRequest, ProxyResponse } from "@/lib/types";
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
});
