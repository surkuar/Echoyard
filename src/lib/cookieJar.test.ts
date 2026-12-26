import { describe, expect, it } from "vitest";
import {
  cookieHeader,
  cookiesFor,
  domainMatches,
  newCookie,
  pathMatches,
  responseCookieSources,
  storeCookies,
  toStoredCookie,
  withJarCookies,
  type StoredCookie,
} from "./cookieJar";
import type { ProxyResponse, ResponseCookie } from "./types";

const NOW = Date.parse("2026-12-11T12:00:00Z");
const c = (
  name: string,
  value: string,
  extra: Partial<ResponseCookie> = {},
): ResponseCookie => ({
  name,
  value,
  httpOnly: false,
  secure: false,
  ...extra,
});
const at = (href: string) => new URL(href);
const jarOf = (...items: [ResponseCookie, string][]) =>
  storeCookies(
    [],
    items.map(([cookie, href]) => ({ cookie, url: at(href) })),
    NOW,
  );
const names = (list: StoredCookie[]) => list.map((x) => `${x.name}=${x.value}`);

describe("matching rules", () => {
  it("matches domains and paths like RFC 6265", () => {
    expect(domainMatches("api.example.com", "example.com")).toBe(true);
    expect(domainMatches("EXAMPLE.com", "example.com")).toBe(true);
    expect(domainMatches("badexample.com", "example.com")).toBe(false);
    expect(domainMatches("1.2.3.4", "2.3.4")).toBe(false);
    expect(pathMatches("/api", "/api")).toBe(true);
    expect(pathMatches("/api/x", "/api")).toBe(true);
    expect(pathMatches("/api/x", "/api/")).toBe(true);
    expect(pathMatches("/apix", "/api")).toBe(false);
    expect(pathMatches("/", "/api")).toBe(false);
  });
});

describe("toStoredCookie", () => {
  it("keeps host-only cookies for the host, with a default path", () => {
    expect(
      toStoredCookie(c("a", "1"), at("https://API.test/v1/login")),
    ).toMatchObject({
      domain: "api.test",
      hostOnly: true,
      path: "/v1",
    });
    expect(
      toStoredCookie(c("a", "1"), at("https://api.test/login"))?.path,
    ).toBe("/");
    expect(
      toStoredCookie(c("a", "1", { path: "nope" }), at("https://x.test/a/b"))
        ?.path,
    ).toBe("/a");
  });

  it("accepts a Domain that covers the host, and rejects others", () => {
    const sub = at("https://api.example.com/");
    expect(
      toStoredCookie(c("a", "1", { domain: ".Example.com" }), sub),
    ).toMatchObject({ domain: "example.com", hostOnly: false });
    expect(
      toStoredCookie(c("a", "1", { domain: "other.com" }), sub),
    ).toBeNull();
    expect(toStoredCookie(c("a", "1", { domain: "com" }), sub)).toBeNull();
    expect(
      toStoredCookie(
        c("a", "1", { domain: "localhost" }),
        at("http://localhost/"),
      ),
    ).toMatchObject({ domain: "localhost" });
  });

  it("reads expiry and flags", () => {
    const stored = toStoredCookie(
      c("a", "1", {
        expires: "Fri, 11 Dec 2026 13:00:00 GMT",
        secure: true,
        httpOnly: true,
        sameSite: "Lax",
      }),
      at("https://x.test/"),
    );
    expect(stored).toMatchObject({
      expires: Date.parse("2026-12-11T13:00:00Z"),
      secure: true,
      httpOnly: true,
      sameSite: "Lax",
    });
    expect(
      toStoredCookie(
        c("a", "1", { expires: "whenever" }),
        at("https://x.test/"),
      ),
    ).not.toHaveProperty("expires");
  });
});

describe("storeCookies", () => {
  it("replaces a cookie with the same name, domain and path, keeping its id", () => {
    const jar = jarOf([c("sid", "old"), "https://x.test/"]);
    const next = storeCookies(
      jar,
      [
        { cookie: c("sid", "new"), url: at("https://x.test/") },
        {
          cookie: c("sid", "other path", { path: "/admin" }),
          url: at("https://x.test/"),
        },
      ],
      NOW,
    );
    expect(names(next)).toEqual(["sid=new", "sid=other path"]);
    expect(next[0].id).toBe(jar[0].id);
  });

  it("deletes cookies that expire, and drops ones already expired", () => {
    const past = "Thu, 01 Jan 2026 00:00:00 GMT";
    let jar = jarOf(
      [c("a", "1"), "https://x.test/"],
      [
        c("b", "2", { expires: "Fri, 11 Dec 2026 12:30:00 GMT" }),
        "https://x.test/",
      ],
    );
    jar = storeCookies(
      jar,
      [{ cookie: c("a", "", { expires: past }), url: at("https://x.test/") }],
      NOW,
    );
    expect(names(jar)).toEqual(["b=2"]);
    // Later, b has expired too.
    expect(storeCookies(jar, [], NOW + 3_600_000)).toEqual([]);
  });

  it("ignores cookies it may not keep", () => {
    expect(
      jarOf([c("a", "1", { domain: "evil.test" }), "https://x.test/"]),
    ).toEqual([]);
  });
});

describe("cookiesFor and cookieHeader", () => {
  const jar = jarOf(
    [c("host", "1"), "https://api.example.com/"],
    [c("wide", "2", { domain: "example.com" }), "https://api.example.com/"],
    [c("deep", "3", { path: "/v1/admin" }), "https://api.example.com/"],
    [c("sec", "4", { secure: true }), "https://api.example.com/"],
    [
      c("old", "5", { expires: "Fri, 11 Dec 2026 12:00:01 GMT" }),
      "https://api.example.com/",
    ],
    [c("local", "6", { secure: true }), "http://localhost:3000/"],
  );

  it("sends host-only cookies to their host only, others to subdomains", () => {
    expect(
      names(cookiesFor(jar, at("https://api.example.com/x"), NOW)),
    ).toEqual(["host=1", "wide=2", "sec=4", "old=5"]);
    expect(names(cookiesFor(jar, at("https://www.example.com/"), NOW))).toEqual(
      ["wide=2"],
    );
  });

  it("puts longer paths first, and checks Secure and expiry", () => {
    expect(
      cookieHeader(
        jar,
        at("http://api.example.com/v1/admin/users"),
        NOW + 5000,
      ),
    ).toBe("deep=3; host=1; wide=2");
    // localhost counts as secure, like in browsers.
    expect(cookieHeader(jar, at("http://localhost:4000/"), NOW)).toBe(
      "local=6",
    );
    expect(cookieHeader(jar, at("https://nothing.test/"), NOW)).toBe("");
  });
});

describe("withJarCookies", () => {
  const jar = jarOf([c("sid", "abc"), "https://x.test/"]);
  it("adds a Cookie header unless the request has one", () => {
    const req = {
      url: "https://x.test/a",
      headers: [["Accept", "*/*"]] as [string, string][],
    };
    expect(withJarCookies(req, jar, NOW).headers).toEqual([
      ["Accept", "*/*"],
      ["Cookie", "sid=abc"],
    ]);
    const own = {
      ...req,
      headers: [["cookie", "mine=1"]] as [string, string][],
    };
    expect(withJarCookies(own, jar, NOW)).toBe(own);
    const bad = { url: "{{host}}/a", headers: [] };
    expect(withJarCookies(bad, jar, NOW)).toBe(bad);
    const other = { url: "https://y.test/", headers: [] };
    expect(withJarCookies(other, jar, NOW)).toBe(other);
  });
});

describe("responseCookieSources", () => {
  it("pairs each cookie with the URL that set it", () => {
    const response = {
      url: "https://app.test/home",
      cookies: [c("hop", "1"), c("final", "2")],
      redirects: [
        {
          status: 302,
          statusText: "Found",
          url: "https://login.test/auth",
          location: "https://app.test/home",
          cookies: [c("hop", "1")],
        },
        {
          status: 302,
          statusText: "Found",
          url: "not a url",
          location: "x",
          cookies: [],
        },
      ],
    } as unknown as ProxyResponse;
    expect(
      responseCookieSources(response, response.url).map(
        (s) => `${s.cookie.name}@${s.url.host}`,
      ),
    ).toEqual(["hop@login.test", "final@app.test"]);
  });

  it("keeps Digest challenge cookies on their own URL when a redirect follows", () => {
    const response = {
      url: "https://b.com/done",
      cookies: [c("c", "1"), c("h", "2"), c("o", "3")],
      challengeCookies: [{ cookie: c("c", "1"), url: "https://a.com/login" }],
      redirects: [
        {
          status: 302,
          statusText: "Found",
          url: "https://a.com/login",
          location: "https://b.com/done",
          cookies: [c("h", "2")],
        },
      ],
    } as unknown as ProxyResponse;
    expect(
      responseCookieSources(response, response.url).map(
        (s) => `${s.cookie.name}@${s.url.host}`,
      ),
    ).toEqual(["c@a.com", "h@a.com", "o@b.com"]);
  });
});

it("makes cookies by hand", () => {
  expect(newCookie(" .Example.com ", "a", "1", "x")).toMatchObject({
    domain: "example.com",
    hostOnly: false,
    path: "/",
  });
  expect(newCookie("x.test", "a", "1").path).toBe("/");
});
