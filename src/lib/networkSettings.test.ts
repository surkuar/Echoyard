import { describe, expect, it } from "vitest";
import {
  bypassesProxy,
  defaultSettings,
  matchesHost,
  type NetworkSettings,
  parseSettings,
  proxyFor,
  publicSettings,
} from "./networkSettings";

const url = (s: string) => new URL(s);

const custom = (patch: Partial<NetworkSettings["proxy"]>): NetworkSettings => ({
  ...defaultSettings(),
  proxy: { ...defaultSettings().proxy, mode: "custom", ...patch },
});

describe("network settings (#59)", () => {
  it("matches certificate hosts, with wildcards and ports", () => {
    const m = (u: string, p: string) => matchesHost(url(u), p);
    expect(m("https://api.example.com/x", "API.example.com")).toBe(true);
    expect(m("https://a.b.example.com", "*.example.com")).toBe(true);
    expect(m("https://example.com", "*.example.com")).toBe(false);
    expect(m("https://badexample.com", "*.example.com")).toBe(false);
    expect(m("https://api.example.com", "api.example.com:443")).toBe(true);
    expect(m("https://api.example.com:8443", "api.example.com:443")).toBe(
      false,
    );
    expect(m("https://[::1]:8443", "[::1]:8443")).toBe(true);
  });

  it("reads a no-proxy list the way curl does", () => {
    const skip = (u: string, list: string) => bypassesProxy(url(u), list);
    expect(skip("http://a.corp.test", "corp.test")).toBe(true);
    expect(skip("http://corp.test", ".corp.test, x")).toBe(true);
    expect(skip("http://notcorp.test", "corp.test")).toBe(false);
    expect(skip("http://anything", "*")).toBe(true);
    expect(skip("http://h.test:81", "h.test:80")).toBe(false);
    expect(skip("http://h.test", "h.test:80")).toBe(true);
    expect(skip("http://[::1]:3000", "::1")).toBe(true);
    expect(skip("http://h.test", "")).toBe(false);
  });

  it("chooses the custom proxy, with its login", () => {
    const s = custom({
      url: "http://p.test:8080",
      username: "ada",
      password: "pw",
    });
    expect(proxyFor(url("https://api.test"), s)).toEqual({
      url: "http://p.test:8080",
      token: `Basic ${Buffer.from("ada:pw").toString("base64")}`,
    });
    expect(proxyFor(url("http://localhost:1"), s)).toBeNull();
    expect(proxyFor(url("https://api.test"), defaultSettings())).toBeNull();
  });

  it("takes the proxy from the environment, never for this machine", () => {
    const s: NetworkSettings = {
      ...defaultSettings(),
      proxy: { ...defaultSettings().proxy, mode: "env" },
    };
    const env = {
      HTTPS_PROXY: "http://u:p%40ss@secure.test:3128",
      http_proxy: "plain.test:80",
      NO_PROXY: "internal.test",
    };
    expect(proxyFor(url("https://api.test"), s, env)).toEqual({
      url: "http://secure.test:3128",
      token: `Basic ${Buffer.from("u:p@ss").toString("base64")}`,
    });
    expect(proxyFor(url("http://api.test"), s, env)).toEqual({
      url: "http://plain.test",
    });
    for (const direct of [
      "https://a.internal.test",
      "http://localhost:3000",
      "http://127.0.0.2",
      "http://[::1]",
    ])
      expect(proxyFor(url(direct), s, env)).toBeNull();
    expect(proxyFor(url("https://api.test"), s, {})).toBeNull();
    expect(() =>
      proxyFor(url("https://api.test"), s, { https_proxy: "http://[" }),
    ).toThrow("isn't a valid URL");
  });

  it("keeps saved secrets unless new ones are given, and hides them", () => {
    const saved = parseSettings({
      proxy: { mode: "custom", url: "http://p.test", password: "pw" },
      clientCerts: [
        {
          id: "c",
          host: "a.test",
          type: "pfx",
          pfxFile: "/a.pfx",
          passphrase: "secret",
        },
      ],
    });
    const shown = publicSettings(saved);
    expect(JSON.stringify(shown)).not.toMatch(/"pw"|secret/);
    expect(shown.proxy.hasPassword).toBe(true);
    expect(shown.clientCerts[0].hasPassphrase).toBe(true);

    const again = parseSettings(shown, saved);
    expect(again).toEqual(saved);
    const cleared = parseSettings(
      { ...shown, proxy: { ...shown.proxy, password: "" } },
      saved,
    );
    expect(cleared.proxy.password).toBe("");
  });

  it("refuses settings it can't use, and says why", () => {
    const proxy = (u: string) => () =>
      parseSettings({ proxy: { mode: "custom", url: u } });
    expect(proxy("proxy")).toThrow("should look like");
    expect(proxy("socks5://p.test")).toThrow("Only http");
    expect(proxy("http://u:p@p.test")).toThrow("Username and Password");
    const cert = (c: object) => () => parseSettings({ clientCerts: [c] });
    expect(cert({ host: "https://a.test" })).toThrow("give a host");
    expect(cert({ host: "a.test", certFile: "/c" })).toThrow("and the key");
    expect(cert({ host: "a.test", type: "pfx" })).toThrow("PFX file");
    // A disabled row can be unfinished.
    expect(cert({ enabled: false })()).toBeTruthy();
    expect(() => parseSettings("x")).toThrow("aren't an object");
    expect(parseSettings({})).toEqual(defaultSettings());
  });
});
