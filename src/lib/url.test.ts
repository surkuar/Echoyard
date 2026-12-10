import { describe, expect, it } from "vitest";
import type { KeyValue } from "./types";
import { paramsFromUrl, parseQuery, splitUrl, urlWithParams } from "./url";

const p = (key: string, value: string, enabled = true, id = key): KeyValue => ({
  id,
  key,
  value,
  enabled,
});

describe("splitUrl", () => {
  it("splits base, query and hash", () => {
    expect(splitUrl("https://a.test/x?y=1&z#frag")).toEqual({
      base: "https://a.test/x",
      query: "y=1&z",
      hash: "#frag",
    });
    expect(splitUrl("a.test")).toEqual({ base: "a.test", query: "", hash: "" });
  });
});

describe("parseQuery", () => {
  it("keeps raw text, including '=' in values and {{variables}}", () => {
    expect(parseQuery("a=1&b&c=x=y&d={{id}}")).toEqual([
      { key: "a", value: "1" },
      { key: "b", value: "" },
      { key: "c", value: "x=y" },
      { key: "d", value: "{{id}}" },
    ]);
  });
});

describe("urlWithParams", () => {
  it("writes enabled params into the query and keeps the hash", () => {
    expect(
      urlWithParams("https://a.test/x?old=1#h", [
        p("a", "1"),
        p("b", "2", false),
        p("c", ""),
      ]),
    ).toBe("https://a.test/x?a=1&c#h");
  });

  it("removes the '?' when no params are enabled", () => {
    expect(urlWithParams("https://a.test/x?a=1", [])).toBe("https://a.test/x");
  });
});

describe("paramsFromUrl", () => {
  it("replaces enabled params, keeps disabled ones and reuses ids by position", () => {
    const prev = [p("a", "1", true, "id-a"), p("off", "x", false, "id-off")];
    const next = paramsFromUrl("https://a.test?a=2&b=3", prev);
    expect(next).toEqual([
      {
        id: "id-a",
        key: "a",
        value: "2",
        enabled: true,
        description: undefined,
      },
      expect.objectContaining({ key: "b", value: "3", enabled: true }),
      prev[1],
    ]);
  });

  it("round-trips with urlWithParams", () => {
    const url = "{{baseUrl}}/search?q={{term}}&page=2";
    expect(urlWithParams(url, paramsFromUrl(url, []))).toBe(url);
  });
});
