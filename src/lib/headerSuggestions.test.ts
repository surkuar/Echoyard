import { describe, expect, it } from "vitest";
import { COMMON_HEADERS, headerValueSuggestions } from "./headerSuggestions";

describe("header suggestions", () => {
  it("offers common headers", () => {
    expect(COMMON_HEADERS).toContain("Content-Type");
  });

  it("suggests values by header name, case-insensitively", () => {
    expect(headerValueSuggestions(" content-TYPE ")).toContain(
      "application/json",
    );
    expect(headerValueSuggestions("X-Unknown")).toEqual([]);
  });
});
