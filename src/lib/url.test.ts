import { describe, expect, it } from "vitest";
import type { KeyValue } from "./types";
import {
  interpolateUrl,
  paramsFromUrl,
  parseQuery,
  splitUrl,
  urlWithParams,
} from "./url";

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

  it("keeps # and & typed into a row inside that row (#103)", () => {
    let url = "https://a.test/s";
    let params: KeyValue[] = [];
    // Typed one character at a time, as the Params table does.
    for (const value of ["a", "a#", "a#b", "a#bc"]) {
      params = [p("q", value)];
      url = urlWithParams(url, params);
    }
    expect(url).toBe("https://a.test/s?q=a%23bc");
    url = urlWithParams(url, [p("q", "AT&T"), p("a=b", "1")]);
    expect(url).toBe("https://a.test/s?q=AT%26T&a%3Db=1");
    expect(parseQuery(splitUrl(url).query)).toHaveLength(2);
    // Read back from the URL, the rows show what was typed.
    expect(paramsFromUrl(url, []).map((r) => [r.key, r.value])).toEqual([
      ["q", "AT&T"],
      ["a=b", "1"],
    ]);
    expect(urlWithParams(url, paramsFromUrl(url, []))).toBe(url);
  });
});

describe("interpolateUrl", () => {
  const vars = {
    baseUrl: "https://x.test/api",
    term: "a&b=c #x",
    name: "a?b#c d",
    plus: "1+1",
    qs: "a=1&b=2",
  };

  it("percent-encodes variable values in query keys and values (#14)", () => {
    expect(interpolateUrl("https://x.test/a?q={{term}}", vars)).toBe(
      "https://x.test/a?q=a%26b%3Dc%20%23x",
    );
    expect(interpolateUrl("https://x.test/?{{plus}}k={{plus}}", vars)).toBe(
      "https://x.test/?1%2B1k=1%2B1",
    );
  });

  it("keeps the literal text the user typed", () => {
    expect(interpolateUrl("https://x.test/a b?q=a%20b&r=x+y#frag", vars)).toBe(
      "https://x.test/a b?q=a%20b&r=x+y#frag",
    );
  });

  it("inserts a leading base URL as is but escapes ?, # and spaces in the path", () => {
    expect(interpolateUrl("{{baseUrl}}/users/{{name}}", vars)).toBe(
      "https://x.test/api/users/a%3Fb%23c%20d",
    );
  });

  it("inserts a query item without = as is, so it can hold several params", () => {
    expect(interpolateUrl("https://x.test/?{{qs}}&z=1", vars)).toBe(
      "https://x.test/?a=1&b=2&z=1",
    );
  });

  it("leaves unknown variables and empty query strings alone", () => {
    expect(interpolateUrl("{{nope}}/a?b={{nope}}", vars)).toBe(
      "{{nope}}/a?b={{nope}}",
    );
    expect(interpolateUrl("https://x.test/?", vars)).toBe("https://x.test/?");
    expect(interpolateUrl("https://x.test/#{{plus}}", vars)).toBe(
      "https://x.test/#1+1",
    );
  });
});
