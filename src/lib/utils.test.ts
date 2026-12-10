import { describe, expect, it } from "vitest";
import { cn, formatBytes, newRequest, statusColor } from "./utils";

describe("formatBytes", () => {
  it("formats bytes, KB and MB", () => {
    expect(formatBytes(512)).toBe("512 B");
    expect(formatBytes(2048)).toBe("2.00 KB");
    expect(formatBytes(3 * 1024 * 1024)).toBe("3.00 MB");
  });
});

describe("statusColor", () => {
  it.each([
    [200, "emerald"],
    [302, "sky"],
    [404, "orange"],
    [503, "rose"],
    [101, "zinc"],
  ])("%i uses %s", (status, colour) => {
    expect(statusColor(status)).toContain(colour);
  });
});

describe("cn", () => {
  it("drops falsy values", () => {
    expect(cn("a", false, null, undefined, "b")).toBe("a b");
  });
});

describe("newRequest", () => {
  it("creates a GET request with unique ids", () => {
    const a = newRequest();
    const b = newRequest({ method: "POST" });
    expect(a.method).toBe("GET");
    expect(b.method).toBe("POST");
    expect(a.id).not.toBe(b.id);
  });
});
