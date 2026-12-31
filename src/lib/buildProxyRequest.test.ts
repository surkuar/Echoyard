import { describe, expect, it } from "vitest";
import { buildProxyRequest } from "./buildProxyRequest";
import { newRequest } from "./utils";

const row = (key: string, value: string, enabled = true) => ({
  id: key,
  key,
  value,
  enabled,
});

describe("buildProxyRequest", () => {
  it("adds https:// when the scheme is missing", () => {
    expect(
      buildProxyRequest(newRequest({ url: " api.example.com/x " })).url,
    ).toBe("https://api.example.com/x");
    expect(buildProxyRequest(newRequest({ url: "http://a.test" })).url).toBe(
      "http://a.test",
    );
  });

  it.each([
    ["localhost:3000/users", "http://localhost:3000/users"],
    ["127.0.0.1?debug=1", "http://127.0.0.1?debug=1"],
    ["[::1]:8080/x", "http://[::1]:8080/x"],
    ["LOCALHOST#marker", "http://LOCALHOST#marker"],
    ["localhost", "http://localhost"],
    ["localhost.example:3000", "https://localhost.example:3000"],
    ["127.0.0.10", "https://127.0.0.10"],
    ["localhost:80@example.test", "https://localhost:80@example.test"],
    ["https://localhost:3000", "https://localhost:3000"],
  ])("chooses the default scheme by host for %s (#112)", (url, expected) => {
    expect(buildProxyRequest(newRequest({ url })).url).toBe(expected);
  });

  it("doesn't add https:// in front of an unresolved variable", () => {
    expect(buildProxyRequest(newRequest({ url: "{{baseUrl}}/x" })).url).toBe(
      "{{baseUrl}}/x",
    );
  });

  it("sends only enabled headers with a key", () => {
    const req = newRequest({
      headers: [row("A", "1"), row("B", "2", false), row("", "3")],
    });
    expect(buildProxyRequest(req).headers).toEqual([["A", "1"]]);
  });

  it("adds a Content-Type for raw bodies unless one is set", () => {
    const base = newRequest({ method: "POST" });
    const json = buildProxyRequest({
      ...base,
      body: { ...base.body, mode: "raw", raw: "{}", rawLanguage: "json" },
    });
    expect(json.body).toEqual({ type: "text", text: "{}" });
    expect(json.headers).toContainEqual(["Content-Type", "application/json"]);

    const custom = buildProxyRequest({
      ...base,
      headers: [row("content-type", "application/vnd.api+json")],
      body: { ...base.body, mode: "raw", raw: "{}", rawLanguage: "json" },
    });
    expect(custom.headers).toEqual([
      ["content-type", "application/vnd.api+json"],
    ]);
  });

  it("builds urlencoded and form-data bodies from enabled fields", () => {
    const base = newRequest({ method: "POST" });
    const fields = [row("a", "1"), row("b", "2", false)];
    expect(
      buildProxyRequest({
        ...base,
        body: { ...base.body, mode: "urlencoded", urlencoded: fields },
      }).body,
    ).toEqual({ type: "urlencoded", fields: [["a", "1"]] });
    expect(
      buildProxyRequest({
        ...base,
        body: { ...base.body, mode: "form-data", formData: fields },
      }).body,
    ).toEqual({ type: "form-data", fields: [["a", "1"]] });
  });

  it("sends no body when mode is none", () => {
    expect(buildProxyRequest(newRequest()).body).toBeUndefined();
  });

  it("resolves variables in URL, headers, auth and body", () => {
    const base = newRequest({ method: "POST" });
    const out = buildProxyRequest(
      {
        ...base,
        url: "{{host}}/users/{{id}}?x={{id}}",
        headers: [row("X-{{id}}", "{{token}}")],
        auth: { type: "bearer", token: "{{token}}" },
        body: {
          ...base.body,
          mode: "raw",
          raw: '{"id": {{id}}}',
          rawLanguage: "json",
        },
      },
      { host: "http://a.test", id: "7", token: "secret" },
    );
    expect(out.url).toBe("http://a.test/users/7?x=7");
    expect(out.headers).toContainEqual(["X-7", "secret"]);
    expect(out.headers).toContainEqual(["Authorization", "Bearer secret"]);
    expect(out.body).toEqual({ type: "text", text: '{"id": 7}' });
  });

  it("encodes basic auth as base64, including non-ASCII", () => {
    const out = buildProxyRequest(
      newRequest({ auth: { type: "basic", username: "ü", password: "p:w" } }),
    );
    expect(out.headers).toEqual([
      ["Authorization", `Basic ${Buffer.from("ü:p:w").toString("base64")}`],
    ]);
  });

  it("does not override an explicit Authorization header", () => {
    const out = buildProxyRequest(
      newRequest({
        headers: [row("authorization", "Custom x")],
        auth: { type: "bearer", token: "t" },
      }),
    );
    expect(out.headers).toEqual([["authorization", "Custom x"]]);
  });

  it("adds an API key as a header or an encoded query param", () => {
    const header = buildProxyRequest(
      newRequest({
        url: "https://a.test",
        auth: { type: "apikey", key: "X-Key", value: "{{k}}", addTo: "header" },
      }),
      { k: "abc" },
    );
    expect(header.headers).toEqual([["X-Key", "abc"]]);
    expect(header.credentialHeaders).toEqual(["X-Key"]);

    const query = buildProxyRequest(
      newRequest({
        url: "https://a.test/p?x=1#top",
        auth: { type: "apikey", key: "api key", value: "a&b", addTo: "query" },
      }),
    );
    expect(query.url).toBe("https://a.test/p?x=1&api%20key=a%26b#top");
    expect(query.credentialHeaders).toBeUndefined();
  });
});

describe("buildProxyRequest fixes", () => {
  it("encodes variable values in the query string (#14)", () => {
    const req = newRequest({ url: "https://x.test/a?q={{term}}" });
    expect(buildProxyRequest(req, { term: "a&b=c #x" }).url).toBe(
      "https://x.test/a?q=a%26b%3Dc%20%23x",
    );
  });

  it.each(["GET", "HEAD"] as const)(
    "sends no body and no automatic Content-Type for %s (#19)",
    (method) => {
      const base = newRequest({ method });
      const out = buildProxyRequest({
        ...base,
        body: { ...base.body, mode: "raw", raw: "{}", rawLanguage: "json" },
      });
      expect(out.body).toBeUndefined();
      expect(out.headers).toEqual([]);
      const form = buildProxyRequest({
        ...base,
        body: { ...base.body, mode: "urlencoded", urlencoded: [row("a", "1")] },
      });
      expect(form.body).toBeUndefined();
    },
  );

  it("passes followRedirects only when turned off (#16)", () => {
    expect(buildProxyRequest(newRequest()).followRedirects).toBeUndefined();
    expect(
      buildProxyRequest(newRequest({ followRedirects: false })).followRedirects,
    ).toBe(false);
  });

  it("passes a request's own timeout only when set (#23)", () => {
    expect(buildProxyRequest(newRequest()).timeoutMs).toBeUndefined();
    expect(buildProxyRequest(newRequest({ timeoutMs: 5000 })).timeoutMs).toBe(
      5000,
    );
  });
});
