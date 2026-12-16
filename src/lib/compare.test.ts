import { describe, expect, it } from "vitest";
import { comparableBody, compareHeaders, previousEntry } from "./compare";
import type { HistoryEntry, ProxyResponse, RequestDraft } from "./types";

const response = (patch: Partial<ProxyResponse>): ProxyResponse => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers: [],
  cookies: [],
  body: "",
  bodyEncoding: "utf8",
  contentType: "",
  sizeBytes: 0,
  timeMs: 1,
  url: "http://x",
  ...patch,
});

describe("comparableBody", () => {
  it("ignores key order and spacing in JSON, keeping big numbers", () => {
    const a = comparableBody(
      response({ body: '{"b":[{"d":1,"c":2}],"a":12345678901234567891}' }),
    );
    const b = comparableBody(
      response({
        body: '{ "a": 12345678901234567891, "b": [ {"c": 2, "d": 1} ] }',
      }),
    );
    expect(a).toEqual(b);
    expect(a.json).toBe(true);
    expect(a.text).toContain('"a": 12345678901234567891');
  });

  it("leaves other text alone and marks binary bodies", () => {
    expect(comparableBody(response({ body: "plain\ntext" }))).toEqual({
      text: "plain\ntext",
      json: false,
    });
    expect(
      comparableBody(
        response({ body: "AAEC", bodyEncoding: "base64", sizeBytes: 3 }),
      ).text,
    ).toBe("Binary data, 3 bytes\nAAEC");
  });
});

describe("previousEntry", () => {
  const request = (url: string) => ({ method: "GET", url }) as RequestDraft;
  const entry = (id: string, url: string) =>
    ({ id, sentAt: `at ${id}`, request: request(url) }) as HistoryEntry;
  // Newest first.
  const history = [
    entry("d", "/a"),
    entry("c", "/b"),
    entry("b", "/a"),
    entry("a", "/a"),
  ];
  const find = (of: { id?: string; savedAt?: string }) =>
    previousEntry(history, request("/a"), of)?.id;

  it("takes the matching response before the one compared", () => {
    expect(find({})).toBe("b");
    expect(find({ id: "b" })).toBe("a");
    expect(find({ savedAt: "at b" })).toBe("a");
    expect(find({ id: "a" })).toBeUndefined();
  });
});

describe("compareHeaders", () => {
  it("matches names ignoring case and marks what differs", () => {
    expect(
      compareHeaders(
        [
          ["Content-Type", "text/plain"],
          ["X-Old", "1"],
          ["set-cookie", "a=1"],
          ["set-cookie", "b=2"],
        ],
        [
          ["content-type", "text/plain"],
          ["X-New", "2"],
          ["Set-Cookie", "a=1"],
        ],
      ),
    ).toEqual([
      {
        name: "Content-Type",
        left: "text/plain",
        right: "text/plain",
        differs: false,
      },
      { name: "set-cookie", left: "a=1\nb=2", right: "a=1", differs: true },
      { name: "X-New", left: undefined, right: "2", differs: true },
      { name: "X-Old", left: "1", right: undefined, differs: true },
    ]);
  });
});
