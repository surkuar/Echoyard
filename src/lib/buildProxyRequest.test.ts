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
});
