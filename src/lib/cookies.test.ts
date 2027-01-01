import { describe, expect, it, vi } from "vitest";
import { cookieHeaderFor, mergeCookies, parseSetCookie } from "./cookies";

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

  it("lets Max-Age take precedence over Expires regardless of order", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
    expect(
      parseSetCookie("a=1; Max-Age=0; Expires=Wed, 01 Jan 2099 00:00:00 GMT")
        ?.expires,
    ).toBe("Thu, 01 Jan 1970 00:00:00 GMT");
    expect(
      parseSetCookie("a=1; Max-Age=-5; Expires=Wed, 01 Jan 2099 00:00:00 GMT")
        ?.expires,
    ).toBe("Thu, 01 Jan 1970 00:00:00 GMT");
    expect(
      parseSetCookie("a=1; Max-Age=60; Expires=Wed, 01 Jan 2099 00:00:00 GMT")
        ?.expires,
    ).toBe("Thu, 01 Jan 2026 00:01:00 GMT");
    expect(
      parseSetCookie("a=1; Expires=Wed, 01 Jan 2099 00:00:00 GMT; Max-Age=60")
        ?.expires,
    ).toBe("Thu, 01 Jan 2026 00:01:00 GMT");
    expect(
      parseSetCookie("a=1; Expires=Wed, 01 Jan 2099 00:00:00 GMT; Max-Age=abc")
        ?.expires,
    ).toBe("Wed, 01 Jan 2099 00:00:00 GMT");
    vi.useRealTimers();
  });

  it("returns null for malformed headers", () => {
    expect(parseSetCookie("")).toBeNull();
    expect(parseSetCookie("novalue")).toBeNull();
    expect(parseSetCookie("=nokey")).toBeNull();
  });
});

describe("cookieHeaderFor", () => {
  const c = (name: string, value: string, extra = {}) => ({
    name,
    value,
    httpOnly: false,
    secure: false,
    ...extra,
  });

  it("sends cookies back to the host that set them, newest value winning", () => {
    const jar = [
      { cookie: c("a", "1"), host: "x.test" },
      { cookie: c("b", "2"), host: "other.test" },
      { cookie: c("a", "3"), host: "x.test" },
    ];
    expect(cookieHeaderFor(new URL("http://x.test/"), jar)).toBe("a=3");
  });

  it("omits cookies deleted or expired during redirects", () => {
    const jar = [
      { cookie: c("session", "old"), host: "x.test" },
      { cookie: c("keep", "1"), host: "x.test" },
      {
        cookie: parseSetCookie(
          "session=gone; Max-Age=0; Expires=Wed, 01 Jan 2099 00:00:00 GMT",
        )!,
        host: "x.test",
      },
      {
        cookie: c("past", "2", { expires: "Thu, 01 Jan 1970 00:00:00 GMT" }),
        host: "x.test",
      },
    ];
    expect(cookieHeaderFor(new URL("http://x.test/"), jar)).toBe("keep=1");
  });

  it("allows a later fresh cookie to replace an expired one", () => {
    const jar = [
      {
        cookie: c("session", "gone", {
          expires: "Thu, 01 Jan 1970 00:00:00 GMT",
        }),
        host: "x.test",
      },
      { cookie: c("session", "new"), host: "x.test" },
    ];
    expect(cookieHeaderFor(new URL("http://x.test/"), jar)).toBe("session=new");
  });

  it("stops sending a cookie when it reaches its expiration time", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2026-01-01T00:00:00Z"));
      const jar = [
        { cookie: parseSetCookie("session=new; Max-Age=60")!, host: "x.test" },
      ];
      const url = new URL("http://x.test/");
      expect(cookieHeaderFor(url, jar)).toBe("session=new");
      vi.advanceTimersByTime(60_000);
      expect(cookieHeaderFor(url, jar)).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });

  it("ignores deletions outside their matching scope and invalid expiration dates", () => {
    const jar = [
      { cookie: c("session", "old"), host: "x.test" },
      {
        cookie: c("session", "gone", {
          expires: "Thu, 01 Jan 1970 00:00:00 GMT",
        }),
        host: "other.test",
      },
      {
        cookie: c("session", "gone", {
          path: "/admin",
          expires: "Thu, 01 Jan 1970 00:00:00 GMT",
        }),
        host: "x.test",
      },
      {
        cookie: c("invalid-date", "1", { expires: "invalid" }),
        host: "x.test",
      },
    ];
    expect(cookieHeaderFor(new URL("http://x.test/"), jar)).toBe(
      "session=old; invalid-date=1",
    );
  });

  it("matches Domain, Path and Secure", () => {
    const jar = [
      { cookie: c("d", "1", { domain: ".x.test" }), host: "x.test" },
      { cookie: c("p", "1", { path: "/admin" }), host: "api.x.test" },
      { cookie: c("s", "1", { secure: true }), host: "api.x.test" },
    ];
    expect(cookieHeaderFor(new URL("http://api.x.test/"), jar)).toBe("d=1");
    expect(cookieHeaderFor(new URL("https://api.x.test/admin/x"), jar)).toBe(
      "d=1; p=1; s=1",
    );
  });
});

describe("mergeCookies", () => {
  it("lets cookies set during redirects replace the request's own", () => {
    expect(mergeCookies("sid=old; theme=dark", "sid=new")).toBe(
      "theme=dark; sid=new",
    );
    expect(mergeCookies("a=1", "")).toBe("a=1");
    expect(mergeCookies(null, "b=2")).toBe("b=2");
    expect(mergeCookies(null, "")).toBe("");
  });
});
