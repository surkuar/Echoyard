import { describe, expect, it } from "vitest";
import { runAssertions, newAssertion } from "./assertions";
import {
  bodyAssertionPick,
  hasAssertionPlaceholder,
  responseAssertionPick,
  assertionExpected,
} from "./responseAssertion";
import { parseJson, type Json } from "./jsonTree";
import type { ProxyResponse } from "./types";

const res: ProxyResponse = {
  ok: true,
  status: 0,
  statusText: "OK",
  headers: [
    ["X-Tag", "a"],
    ["x-tag", "b"],
  ],
  cookies: [],
  body: '{"a.b":[{"a\\"b":9007199254740993}],"string":"quote\\\"","nil":null,"list":[1,2],"empty":{}}',
  bodyEncoding: "utf8",
  contentType: "application/json",
  sizeBytes: 100,
  timeMs: 1,
  url: "http://example.test/",
};

function expectPass(
  pick: NonNullable<ReturnType<typeof responseAssertionPick>>,
  operator: "eq" | "isDefined" | "isType" | "contains",
) {
  const row = newAssertion({
    target: pick.target,
    operator,
    expected: assertionExpected(pick.value, operator),
  });
  expect(runAssertions([row], res)[0].passed).toBe(true);
}

describe("assertions from response picks", () => {
  it("retains nested array indexes, quoted keys and a lossless large integer", () => {
    const data = parseJson(res.body) as Record<string, Json>;
    const value = ((data["a.b"] as Json[])[0] as Record<string, Json>)['a"b'];
    const pick = bodyAssertionPick(["a.b", 0, 'a"b'], value)!;
    expect(pick.target).toBe('res.body["a.b"][0]["a"b"]');
    expect(assertionExpected(pick.value, "eq")).toBe("9007199254740993");
    expectPass(pick, "eq");
    expectPass(pick, "isType");
  });
  it("refuses an unrepresentable path instead of pointing to a different value", () => {
    expect(bodyAssertionPick(["a\"]b']c"], "x")).toBeNull();
  });
  it("reads status 0 and joins repeated case-varied headers exactly as assertions do", () => {
    const status = responseAssertionPick(res, "res.status")!;
    const header = responseAssertionPick(res, "res.headers.x-tag")!;
    expect(assertionExpected(status.value, "eq")).toBe("0");
    expect(assertionExpected(header.value, "eq")).toBe("a, b");
    expectPass(status, "eq");
    expectPass(header, "contains");
    expect(responseAssertionPick(res, "res.headers.missing")).toBeNull();
  });
  it("preserves null, strings and container equality; uses meaningful type/contains defaults", () => {
    for (const target of [
      "res.body.string",
      "res.body.nil",
      "res.body.list",
      "res.body.empty",
      "res.body",
    ]) {
      const pick = responseAssertionPick(res, target)!;
      expectPass(pick, "eq");
      expectPass(pick, "isDefined");
      expectPass(pick, "isType");
    }
    expect(assertionExpected(null, "isDefined")).toBe("");
    expectPass(responseAssertionPick(res, "res.body.list")!, "contains");
    expectPass(responseAssertionPick(res, "res.body")!, "contains");
  });
});

it("rejects interpolated targets and detects expected values that need a warning", () => {
  expect(bodyAssertionPick(["{{name}}"], "42")).toBeNull();
  expect(hasAssertionPlaceholder("{{$guid}}")).toBe(true);
  expect(hasAssertionPlaceholder("a {{ token }} b")).toBe(true);
  expect(hasAssertionPlaceholder("ordinary braces {}")).toBe(false);
});
