import { describe, expect, it } from "vitest";
import { MAX_TIMEOUT_MS, clampTimeout } from "./timeout";

describe("clampTimeout", () => {
  it("treats empty, zero, negative and NaN as not set", () => {
    for (const v of [undefined, 0, -5, NaN, Infinity])
      expect(clampTimeout(v)).toBeUndefined();
  });

  it("rounds and caps at the proxy's maximum", () => {
    expect(clampTimeout(1500.4)).toBe(1500);
    expect(clampTimeout(10 * MAX_TIMEOUT_MS)).toBe(MAX_TIMEOUT_MS);
  });
});
