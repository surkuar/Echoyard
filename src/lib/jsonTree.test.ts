import { describe, expect, it } from "vitest";
import {
  containerPaths,
  isContainer,
  LosslessNumber,
  matchingPaths,
  parseJson,
} from "./jsonTree";

const data = {
  user: { name: "Ada", tags: ["admin", "dev"] },
  count: 3,
  ok: null,
};

describe("matchingPaths", () => {
  it("finds matching keys and values and marks their ancestors", () => {
    const { paths, count } = matchingPaths(data, "ad");
    expect(count).toBe(2); // "Ada" and "admin"
    expect([...paths].sort()).toEqual([
      "$",
      "$.user",
      "$.user.name",
      "$.user.tags",
      "$.user.tags.0",
    ]);
  });

  it("matches keys case-insensitively", () => {
    expect(matchingPaths(data, "COUNT").count).toBe(1);
  });

  it("returns nothing for an empty query", () => {
    expect(matchingPaths(data, "").count).toBe(0);
  });
});

describe("containerPaths", () => {
  it("lists every object and array", () => {
    expect(containerPaths(data)).toEqual(["$", "$.user", "$.user.tags"]);
  });
});

describe("parseJson (#15)", () => {
  it("keeps numbers a JS number can't hold exactly", () => {
    const data = parseJson(
      '{"id":12345678901234567891,"small":42,"f":1.5,"e":1e3,"neg":-9007199254740993}',
    ) as Record<string, unknown>;
    expect(data.id).toBeInstanceOf(LosslessNumber);
    expect(String(data.id)).toBe("12345678901234567891");
    expect(String(data.neg)).toBe("-9007199254740993");
    expect(String(data.e)).toBe("1e3");
    expect(data.small).toBe(42);
    expect(data.f).toBe(1.5);
  });

  it("treats lossless numbers as values, not containers, and searches their text", () => {
    const data = parseJson('{"id":12345678901234567891}');
    expect(isContainer((data as Record<string, never>).id)).toBe(false);
    expect(containerPaths(data)).toEqual(["$"]);
    expect(matchingPaths(data, "67891").paths).toEqual(new Set(["$", "$.id"]));
  });

  it("throws on invalid JSON", () => {
    expect(() => parseJson("{nope")).toThrow();
  });
});
