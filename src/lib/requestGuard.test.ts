import { describe, expect, it } from "vitest";
import {
  checkApiRequest,
  hostname,
  isAllowedHost,
  type GuardInput,
} from "./requestGuard";

const base: GuardInput = {
  method: "POST",
  pathname: "/api/proxy",
  host: "localhost:3000",
  origin: "http://localhost:3000",
  fetchSite: "same-origin",
  contentType: "application/json",
};

const check = (over: Partial<GuardInput>) =>
  checkApiRequest({ ...base, ...over });

describe("hostname", () => {
  it("drops the port, keeps IPv6 brackets and lowercases", () => {
    expect(hostname("LocalHost:3000")).toBe("localhost");
    expect(hostname("[::1]:3000")).toBe("[::1]");
    expect(hostname("[::1")).toBe("[::1");
    expect(hostname("127.0.0.1")).toBe("127.0.0.1");
  });
});

describe("isAllowedHost", () => {
  it("allows loopback names and the configured extras only", () => {
    expect(isAllowedHost("localhost:3000")).toBe(true);
    expect(isAllowedHost("127.0.0.1:3000")).toBe(true);
    expect(isAllowedHost("[::1]:3000")).toBe(true);
    expect(isAllowedHost(null)).toBe(false);
    expect(isAllowedHost("attacker.example:3000")).toBe(false);
    expect(isAllowedHost("127.0.0.1.attacker.example")).toBe(false);
    expect(isAllowedHost("my-pc.lan:3000", " my-pc.lan , ,other")).toBe(true);
  });
});

describe("checkApiRequest", () => {
  it("lets Echoyard's own requests through", () => {
    expect(check({})).toBeNull();
    expect(check({ origin: null, fetchSite: null })).toBeNull();
    expect(
      check({
        pathname: "/api/mocks/abc",
        method: "PUT",
        host: "127.0.0.1:3000",
        origin: "http://127.0.0.1:3000",
      }),
    ).toBeNull();
    expect(
      check({ contentType: "application/json; charset=utf-8" }),
    ).toBeNull();
  });

  it("refuses other host names (DNS rebinding)", () => {
    for (const pathname of ["/api/proxy", "/api/mocks", "/api/mock/x/y"]) {
      expect(
        check({
          pathname,
          host: "rebind.attacker.example:3000",
          origin: "http://rebind.attacker.example:3000",
        })?.status,
      ).toBe(403);
    }
    expect(check({ host: null })?.status).toBe(403);
  });

  it("refuses the proxy and mock API to other websites", () => {
    expect(check({ origin: "https://evil.example" })?.status).toBe(403);
    expect(check({ origin: "http://localhost:5173" })?.status).toBe(403);
    expect(check({ origin: "null" })?.status).toBe(403);
    expect(check({ origin: null, fetchSite: "cross-site" })?.status).toBe(403);
    expect(check({ origin: null, fetchSite: "same-site" })?.status).toBe(403);
    expect(
      check({
        pathname: "/api/mocks/abc",
        method: "DELETE",
        origin: "https://evil.example",
      })?.status,
    ).toBe(403);
    expect(
      check({ pathname: "/api/mocks", method: "GET", fetchSite: "cross-site" })
        ?.status,
    ).toBe(403);
  });

  it("keeps mock servers open to other origins", () => {
    expect(
      check({
        pathname: "/api/mock/shop/items",
        method: "GET",
        origin: "http://localhost:5173",
        fetchSite: "same-site",
        contentType: null,
      }),
    ).toBeNull();
  });

  it("requires JSON for the proxy", () => {
    expect(check({ contentType: "text/plain" })?.status).toBe(415);
    expect(check({ contentType: null })?.status).toBe(415);
    expect(
      check({ pathname: "/api/mocks/a", method: "PUT", contentType: null }),
    ).toBeNull();
  });
});

describe("checkApiRequest for the network settings (#59)", () => {
  const settings = { pathname: "/api/settings", method: "PUT" };

  it("only takes them from Echoyard's own pages, as JSON", () => {
    expect(check(settings)).toBeNull();
    expect(check({ ...settings, method: "GET", contentType: null })).toBeNull();
    expect(check({ ...settings, origin: "https://evil.test" })?.status).toBe(
      403,
    );
    expect(check({ ...settings, fetchSite: "cross-site" })?.status).toBe(403);
    expect(check({ ...settings, contentType: "text/plain" })?.status).toBe(415);
  });
});

describe("checkApiRequest for the workspace (#51)", () => {
  const workspace = { pathname: "/api/workspace", method: "PUT" };

  it("only answers Echoyard's own pages, and takes JSON", () => {
    expect(check(workspace)).toBeNull();
    for (const pathname of ["/api/workspace", "/api/workspace/version"])
      expect(
        check({ pathname, method: "GET", origin: "https://evil.test" })?.status,
      ).toBe(403);
    expect(check({ ...workspace, contentType: "text/plain" })?.status).toBe(
      415,
    );
  });
});

describe("checkApiRequest for Git (#143)", () => {
  it("only answers Echoyard's own pages, and takes JSON", () => {
    expect(check({ pathname: "/api/git" })).toBeNull();
    for (const pathname of ["/api/git", "/api/git/diff"])
      expect(
        check({ pathname, method: "GET", origin: "https://evil.test" })?.status,
      ).toBe(403);
    expect(
      check({ pathname: "/api/git", contentType: "text/plain" })?.status,
    ).toBe(415);
  });
});

describe("checkApiRequest for WebSockets (#57)", () => {
  it("keeps the relay for Echoyard's own pages", () => {
    for (const pathname of ["/api/ws", "/api/ws/abc"]) {
      expect(check({ pathname })).toBeNull();
      expect(check({ pathname, origin: "https://evil.test" })?.status).toBe(
        403,
      );
      expect(check({ pathname, contentType: "text/plain" })?.status).toBe(415);
    }
  });
});
