import { describe, expect, it } from "vitest";
import type { CollectionFolder, HistoryEntry, RequestDraft } from "../types";
import { newRequest } from "../utils";
import { fixture } from "./__fixtures__/read";
import { fromHar, harFilename, isHar, toHar } from "./har";

const load = (name: string) => fromHar(JSON.parse(fixture(name)), name);
const pairs = (rows: { key: string; value: string; enabled: boolean }[]) =>
  rows.map((r) => [r.key, r.value]);
const hosts = (c: CollectionFolder) =>
  c.children.map((f) => (f.type === "folder" ? f.name : "?"));
const req = (c: CollectionFolder, host: number, i: number): RequestDraft => {
  const folder = c.children[host] as CollectionFolder;
  const node = folder.children[i];
  if (node.type !== "request") throw new Error("not a request");
  expect(node.request.savedId).toBe(node.id);
  return node.request;
};

describe("fromHar", () => {
  it("imports a Chrome HAR: a folder per host, without pseudo headers", () => {
    const { collection, warnings } = load("chrome.har");
    expect(collection.name).toBe("chrome");
    expect(hosts(collection)).toEqual(["api.example.com", "www.example.com"]);

    const order = req(collection, 0, 0);
    expect(order).toMatchObject({
      name: "POST /v1/orders",
      method: "POST",
      url: "https://api.example.com/v1/orders?expand=items",
    });
    expect(pairs(order.params)).toEqual([["expand", "items"]]);
    expect(pairs(order.headers)).toEqual([
      ["accept", "application/json"],
      ["content-type", "application/json"],
      ["cookie", "sid=abc; theme=dark"],
      ["authorization", "Bearer t0k3n"],
    ]);
    expect(order.body).toMatchObject({
      mode: "raw",
      rawLanguage: "json",
      raw: '{"item":"tea","qty":2}',
    });
    expect(req(collection, 0, 1).method).toBe("GET");

    const login = req(collection, 1, 0);
    expect(login.body.mode).toBe("urlencoded");
    expect(pairs(login.body.urlencoded)).toEqual([
      ["user", "ada"],
      ["pass", "p@ss word"],
    ]);
    expect(warnings).toEqual([
      "1 request(s) with data:, blob: or other non-HTTP URLs were skipped.",
      "1 WebSocket connection(s) were skipped.",
    ]);
  });

  it("imports a Firefox HAR: cookies, multipart, XML and odd entries", () => {
    const { collection, warnings } = load("firefox.har");
    expect(hosts(collection)).toEqual(["localhost:8080"]);
    const upload = req(collection, 0, 0);
    expect(upload.method).toBe("PUT");
    // Host, Content-Length, Connection and the boundary Content-Type go;
    // repeated headers are kept once; cookies become a Cookie header.
    expect(pairs(upload.headers)).toEqual([
      ["User-Agent", "Mozilla/5.0"],
      ["X-Trace", "1"],
      ["Cookie", "sid=xyz"],
    ]);
    expect(upload.body.mode).toBe("form-data");
    expect(pairs(upload.body.formData)).toEqual([["title", "Q4"]]);
    expect(req(collection, 0, 1).body).toMatchObject({
      mode: "raw",
      raw: "<note/>",
      rawLanguage: "xml",
    });
    expect(pairs(req(collection, 0, 2).body.urlencoded)).toEqual([
      ["a", "1"],
      ["b", "two words"],
      ["flag", ""],
    ]);
    expect(warnings).toEqual([
      "1 request(s) with data:, blob: or other non-HTTP URLs were skipped.",
      "Requests using CONNECT were skipped, because those methods aren't supported.",
      "2 entries had no usable URL and were skipped.",
      "1 file upload field(s) were left out.",
      "1 multipart body(ies) had no field list, so they were left out.",
    ]);
  });

  it("handles plain text bodies, GET bodies and empty files", () => {
    const { collection, warnings } = fromHar(
      {
        log: {
          entries: [
            {
              request: {
                method: "POST",
                url: "https://x.test/t",
                postData: { mimeType: "text/plain", text: "hi" },
              },
            },
            {
              request: {
                url: "https://x.test/g",
                postData: { mimeType: "text/plain", text: "ignored" },
              },
            },
          ],
        },
      },
      "",
    );
    expect(collection.name).toBe("HAR import");
    expect(req(collection, 0, 0).body).toMatchObject({
      raw: "hi",
      rawLanguage: "text",
    });
    expect(req(collection, 0, 1).body.mode).toBe("none");
    expect(warnings).toEqual([]);
    expect(fromHar({ log: { entries: [] } }).warnings).toEqual([
      "The HAR file has no requests in it.",
    ]);
  });

  it("rejects files that aren't HAR", () => {
    expect(isHar(JSON.parse(fixture("not-har.json")))).toBe(false);
    expect(() => fromHar({ info: {} })).toThrow("isn't a HAR file");
  });
});

describe("toHar", () => {
  const entry = (
    id: string,
    sentAt: string,
    request: Partial<RequestDraft>,
    extra: Partial<HistoryEntry> = {},
  ): HistoryEntry => ({
    id,
    sentAt,
    request: newRequest(request),
    status: 200,
    timeMs: 42,
    ...extra,
  });
  const base = newRequest().body;
  const history: HistoryEntry[] = [
    entry(
      "2",
      "2026-12-02T00:00:00.000Z",
      {
        method: "POST",
        url: "{{host}}/items?tag=a%20b",
        headers: [{ id: "h", key: "X-Trace", value: "1", enabled: true }],
        auth: { type: "bearer", token: "{{token}}" },
        body: { ...base, mode: "raw", raw: '{"a":1}', rawLanguage: "json" },
      },
      { mocked: true },
    ),
    entry(
      "1",
      "2026-12-01T00:00:00.000Z",
      {
        method: "PUT",
        url: "https://x.test/form",
        body: {
          ...base,
          mode: "urlencoded",
          urlencoded: [{ id: "f", key: "a b", value: "c&d", enabled: true }],
        },
      },
      { status: undefined, error: "Connection refused", timeMs: undefined },
    ),
    entry("3", "2026-12-03T00:00:00.000Z", {
      method: "POST",
      url: "https://x.test/upload",
      body: {
        ...base,
        mode: "form-data",
        formData: [{ id: "g", key: "note", value: "hi", enabled: true }],
      },
    }),
    entry("4", "2026-12-04T00:00:00.000Z", { url: "https://x.test/plain" }),
  ];

  it("exports history oldest first, resolved, with status and timing", () => {
    const har = toHar(
      history,
      { host: "https://api.test", token: "T" },
      "1.2.3",
    );
    expect(har.log.version).toBe("1.2");
    expect(har.log.creator).toEqual({ name: "Echoyard", version: "1.2.3" });
    expect(har.log.comment).toContain("only their status and timing");
    const [form, post, upload, plain] = har.log.entries as unknown as Record<
      string,
      never
    >[];
    expect(post).toMatchObject({
      startedDateTime: "2026-12-02T00:00:00.000Z",
      time: 42,
      timings: { send: 0, wait: 42, receive: 0 },
      comment: "Answered by an Echoyard mock server.",
      request: {
        method: "POST",
        url: "https://api.test/items?tag=a%20b",
        queryString: [{ name: "tag", value: "a b" }],
        postData: { mimeType: "application/json", text: '{"a":1}' },
        bodySize: 7,
      },
      response: { status: 200, content: { size: -1, mimeType: "" } },
    });
    expect(post.request).toMatchObject({
      headers: expect.arrayContaining([
        { name: "X-Trace", value: "1" },
        { name: "Authorization", value: "Bearer T" },
      ]),
    });
    expect(form).toMatchObject({
      time: 0,
      request: {
        postData: {
          mimeType: "application/x-www-form-urlencoded",
          params: [{ name: "a b", value: "c&d" }],
          text: "a+b=c%26d",
        },
      },
      response: { status: 0, _error: "Connection refused" },
    });
    expect(upload).toMatchObject({
      request: {
        postData: {
          mimeType: "multipart/form-data",
          params: [{ name: "note", value: "hi" }],
        },
        bodySize: -1,
      },
    });
    expect(plain).toMatchObject({ request: { bodySize: 0 } });
    expect(plain.request).not.toHaveProperty("postData");
  });

  it("round-trips through import", () => {
    const back = fromHar(toHar(history, { host: "https://api.test" }));
    expect(hosts(back.collection)).toEqual(["x.test", "api.test"]);
    const post = req(back.collection, 1, 0);
    expect(post.method).toBe("POST");
    expect(post.body.raw).toBe('{"a":1}');
    const form = req(back.collection, 0, 0);
    expect(pairs(form.body.urlencoded)).toEqual([["a b", "c&d"]]);
  });

  it("names the file by date", () => {
    expect(harFilename(new Date("2026-12-10T05:00:00Z"))).toBe(
      "echoyard-history-2026-12-10.har",
    );
  });
});
