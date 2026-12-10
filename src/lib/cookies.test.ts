import { describe, expect, it, vi } from "vitest";
import { parseSetCookie } from "./cookies";

describe("parseSetCookie", () => {
  it("parses name, value and flags", () => {
    expect(
      parseSetCookie(
        "sid=abc; Path=/; Domain=example.com; HttpOnly; Secure; SameSite=Strict",
      ),
    ).toEqual({
      name: "sid",
      value: "abc",
      path: "/",
      domain: "example.com",
      httpOnly: true,
      secure: true,
      sameSite: "Strict",
    });
  });

  it("keeps '=' inside the value", () => {
    expect(parseSetCookie("token=a=b=c")?.value).toBe("a=b=c");
  });

  it("turns Max-Age into an absolute expiry", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    expect(parseSetCookie("x=1; Max-Age=60")?.expires).toBe(
      "Thu, 01 Jan 2026 00:01:00 GMT",
    );
    vi.useRealTimers();
  });

  it("returns null for malformed headers", () => {
    expect(parseSetCookie("")).toBeNull();
    expect(parseSetCookie("novalue")).toBeNull();
    expect(parseSetCookie("=nokey")).toBeNull();
  });
});
