import { describe, expect, it } from "vitest";
import { containerPaths, matchingPaths } from "./jsonTree";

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
