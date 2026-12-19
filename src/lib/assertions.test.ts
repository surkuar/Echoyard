import { describe, expect, it } from "vitest";
import {
  newAssertion,
  parsePath,
  runAssertions,
  summarize,
} from "./assertions";
import type { Assertion, ProxyResponse } from "./types";

const res = (over: Partial<ProxyResponse> = {}): ProxyResponse => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers: [
    ["Content-Type", "application/json; charset=utf-8"],
    ["X-Tag", "a"],
    ["x-tag", "b"],
  ],
  cookies: [],
  body: JSON.stringify({
    id: 7,
    name: "Ada",
    tags: ["x", "y"],
    items: [{ id: 1, price: 9.5 }],
    "odd key": true,
    nothing: null,
  }),
  bodyEncoding: "utf8",
  contentType: "application/json",
  sizeBytes: 100,
  timeMs: 120,
  url: "http://x/",
  ...over,
});

const run = (rows: Partial<Assertion>[], r: ProxyResponse = res(), vars = {}) =>
  runAssertions(
    rows.map((a) => newAssertion(a)),
    r,
    vars,
  );

describe("parsePath", () => {
  it("reads dots, indexes and quoted keys", () => {
    expect(parsePath(".a.b[0].c")).toEqual(["a", "b", "0", "c"]);
    expect(parsePath('["odd key"].x')).toEqual(["odd key", "x"]);
    expect(parsePath("[1")).toBeNull();
  });
});

describe("runAssertions", () => {
  it("checks status, time and headers", () => {
    const out = run([
      { target: "res.status", operator: "eq", expected: "200" },
      { target: "res.responseTime", operator: "lt", expected: "500" },
      {
        target: "res.headers.content-type",
        operator: "contains",
        expected: "json",
      },
      { target: "res.headers.X-Tag", operator: "eq", expected: "a, b" },
      { target: "res.headers.missing", operator: "isDefined" },
    ]);
    expect(out.map((t) => t.passed)).toEqual([true, true, true, true, false]);
    expect(out[4].message).toBe("There is no missing header");
  });

  it("checks body paths with every operator", () => {
    const out = run([
      { target: "res.body.name", operator: "eq", expected: "Ada" },
      { target: "res.body.name", operator: "neq", expected: "Bob" },
      { target: "res.body.items[0].price", operator: "gt", expected: "9" },
      { target: "res.body.items.0.id", operator: "eq", expected: "1" },
      { target: "res.body.tags", operator: "contains", expected: "y" },
      { target: "res.body", operator: "contains", expected: "tags" },
      { target: "res.body.name", operator: "matches", expected: "/^ad/i" },
      { target: 'res.body["odd key"]', operator: "eq", expected: "true" },
      { target: "res.body.nothing", operator: "isType", expected: "null" },
      { target: "res.body.tags", operator: "isType", expected: "array" },
      {
        target: "res.body.items[0].id",
        operator: "isType",
        expected: "integer",
      },
      { target: "res.body.tags", operator: "eq", expected: '["x", "y"]' },
    ]);
    expect(out.filter((t) => !t.passed)).toEqual([]);
  });

  it("compares objects and arrays by their whole value (#102)", () => {
    const long = "x".repeat(150);
    const body = res({
      body: `{"a": "${long}", "b": 999, "big": [12345678901234567891]}`,
    });
    const [differs, sameOtherOrder, keyMissing, bigOther, bigSame, notEq] = run(
      [
        {
          target: "res.body",
          operator: "eq",
          expected: `{"a": "${long}", "b": 2}`,
        },
        {
          target: "res.body",
          operator: "eq",
          expected: `{"big": [12345678901234567891.0], "b": 999.0, "a": "${long}"}`,
        },
        { target: "res.body", operator: "eq", expected: '{"a": 1}' },
        {
          target: "res.body.big",
          operator: "eq",
          expected: "[12345678901234567892]",
        },
        {
          target: "res.body.big",
          operator: "contains",
          expected: "12345678901234567891",
        },
        {
          target: "res.body",
          operator: "neq",
          expected: `{"a": "${long}", "b": 2}`,
        },
      ],
      body,
    );
    expect(differs.passed).toBe(false);
    expect(sameOtherOrder.passed).toBe(true);
    expect(keyMissing.passed).toBe(false);
    expect(bigOther.passed).toBe(false);
    expect(bigSame.passed).toBe(true);
    expect(notEq.passed).toBe(true);
  });

  it("explains failures", () => {
    const out = run([
      { target: "res.body.name", operator: "eq", expected: "Bob" },
      { target: "res.body.items[3].id", operator: "isDefined" },
      { target: "res.body.name", operator: "gt", expected: "1" },
      { target: "res.body.name", operator: "matches", expected: "(" },
      { target: "res.body.name", operator: "isType", expected: "thing" },
      { target: "res.nope", operator: "eq", expected: "1" },
    ]);
    expect(out.every((t) => !t.passed)).toBe(true);
    expect(out[0].message).toBe('got "Ada"');
    expect(out[1].message).toBe("body.items.3 is not there");
    expect(out[2].message).toContain("not a number");
    expect(out[3].message).toContain("Invalid regex");
    expect(out[4].message).toContain('Unknown type "thing"');
    expect(out[5].message).toContain("Unknown target");
  });

  it("fills in variables, skips disabled and blank rows, keeps big numbers", () => {
    const big = res({ body: '{"id": 12345678901234567891}' });
    const out = run(
      [
        { target: "res.status", operator: "eq", expected: "{{code}}" },
        {
          target: "res.status",
          operator: "eq",
          expected: "500",
          enabled: false,
        },
        { target: "  ", operator: "eq", expected: "1" },
        {
          target: "res.body.id",
          operator: "eq",
          expected: "12345678901234567891",
        },
      ],
      big,
      { code: "200" },
    );
    expect(out.map((t) => [t.name, t.passed])).toEqual([
      ["res.status eq 200", true],
      ["res.body.id eq 12345678901234567891", true],
    ]);
    expect(summarize(out)).toEqual({ passed: 2, total: 2 });
  });

  it("handles text and binary bodies", () => {
    const text = res({ body: "hello world" });
    expect(
      run(
        [{ target: "res.body", operator: "contains", expected: "world" }],
        text,
      )[0].passed,
    ).toBe(true);
    expect(
      run([{ target: "res.body.a", operator: "isDefined" }], text)[0].message,
    ).toBe("The body is not JSON");
    const bin = res({ body: "AAAA", bodyEncoding: "base64" });
    expect(
      run([{ target: "res.body", operator: "isDefined" }], bin)[0].message,
    ).toBe("The body is binary");
  });
});
