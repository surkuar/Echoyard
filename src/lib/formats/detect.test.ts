import { describe, expect, it } from "vitest";
import { fixture } from "./__fixtures__/read";
import {
  describeImport,
  detectFormat,
  MAX_IMPORT_BYTES,
  prepareImport,
} from "./detect";
import { POSTMAN_SCHEMA } from "./postman";

const collection = JSON.stringify({
  info: { name: "Demo", schema: POSTMAN_SCHEMA },
  item: [
    { name: "Users", item: [{ name: "List", request: "https://x.test/u" }] },
    { name: "Health", request: { method: "GET", url: "https://x.test/h" } },
  ],
  variable: [{ key: "baseUrl", value: "https://x.test" }],
});

describe("detectFormat", () => {
  it.each([
    [collection, "", "postman-collection"],
    [fixture("postman.postman_environment.json"), "", "postman-environment"],
    [fixture("postman-globals.json"), "", "postman-environment"],
    [fixture("backup-v1.json"), "", "echoyard-backup"],
    [fixture("chrome-bash.curl.txt"), "", "curl"],
    [fixture("openapi.yaml"), "", "openapi"],
    ['{"swagger":"2.0"}', "", "openapi"],
    [fixture("insomnia.json"), "", "insomnia"],
    ["_type: export\n", "", "insomnia"],
    [fixture("sample.har"), "", "har"],
    [fixture("firefox.har"), "", "har"],
    [fixture("insomnia-v5.yaml"), "", "insomnia"],
    [fixture("not-har.json"), "", "unknown"],
    ["not json", "x.har", "har"],
    [fixture("not-openapi.yaml"), "", "yaml"],
    ["openapi: 3.0.0\ninfo: [oops\n", "", "openapi"],
    ["a: 1", "thing.yml", "yaml"],
    [fixture("unknown.json"), "", "unknown"],
    ["42", "", "unknown"],
    ["hello", "", "unknown"],
  ])("detects %#", (text, filename, format) => {
    expect(detectFormat(text, filename)).toBe(format);
  });
});

describe("prepareImport", () => {
  it("previews a Postman collection", () => {
    const plan = prepareImport(collection);
    expect(plan.format).toBe("postman-collection");
    expect(describeImport(plan)).toBe(
      'Postman collection "Demo": found 2 requests in 2 folders, 1 collection variable.',
    );
  });

  it("previews a Postman environment", () => {
    const plan = prepareImport(fixture("postman.postman_environment.json"));
    expect(describeImport(plan)).toBe(
      'Postman environment "Staging": found 3 variables.',
    );
    expect(plan.warnings).toEqual([]);
  });

  it("previews OpenAPI documents in YAML and JSON", () => {
    const yaml = prepareImport(fixture("petstore-3.0.yaml"), "petstore.yaml");
    expect(yaml.format).toBe("openapi");
    expect(describeImport(yaml)).toBe(
      'OpenAPI 3.0.3 "Swagger Petstore": found 7 requests in 3 folders, 1 environment.',
    );
    expect(yaml.warnings).toHaveLength(4);
    expect(describeImport(prepareImport(fixture("swagger-2.0.json")))).toBe(
      'Swagger 2.0 "Legacy Users": found 4 requests in 2 folders, 1 environment.',
    );
    // A minimal document imports with a warning.
    const empty = prepareImport(fixture("openapi.yaml"));
    expect(describeImport(empty)).toBe(
      'OpenAPI 3.0.3 "Pets": found 0 requests in 1 folder, 1 environment.',
    );
  });

  it("previews HAR files and Insomnia exports", () => {
    expect(
      describeImport(prepareImport(fixture("chrome.har"), "chrome.har")),
    ).toBe('HAR file "chrome": found 3 requests to 2 hosts.');
    expect(describeImport(prepareImport(fixture("sample.har")))).toBe(
      'HAR file "HAR import": found 0 requests to 0 hosts.',
    );
    const v4 = prepareImport(fixture("insomnia-v4.json"));
    expect(describeImport(v4)).toBe(
      "Insomnia export: found 6 requests in 3 folders, 2 environments.",
    );
    expect(v4.warnings).toHaveLength(8);
    expect(
      describeImport(prepareImport(fixture("insomnia-v5.yaml"), "notes.yaml")),
    ).toBe("Insomnia export: found 3 requests in 2 folders, 1 environment.");
    expect(describeImport(prepareImport(fixture("insomnia.json")))).toBe(
      "Insomnia export: found 0 requests in 1 folder, 0 environments.",
    );
  });

  it("previews a cURL command", () => {
    const plan = prepareImport("curl -X DELETE https://x.test/u/1");
    expect(describeImport(plan)).toBe(
      "cURL command: found a DELETE request to https://x.test/u/1.",
    );
  });

  it("previews a backup", () => {
    const plan = prepareImport(fixture("backup-v1.json"));
    expect(describeImport(plan)).toBe(
      "Echoyard backup from 2026-12-01: found 2 requests in 2 folders, 2 environments, 1 history entry and 1 mock server.",
    );
    const undated = prepareImport(
      JSON.stringify({ app: "echoyard", kind: "backup", version: 1, data: {} }),
    );
    expect(describeImport(undated)).toBe(
      "Echoyard backup: found 0 requests in 0 folders, 0 environments, 0 history entries and 0 mock servers.",
    );
  });

  it("gives clear errors for bad or unsupported input", () => {
    expect(() => prepareImport("   ")).toThrow("nothing to import");
    expect(() => prepareImport(fixture("truncated.json"))).toThrow(
      "isn't valid JSON",
    );
    expect(() => prepareImport(fixture("unknown.json"))).toThrow(
      "isn't valid JSON, or isn't a format",
    );
    expect(() => prepareImport("hello")).toThrow("doesn't recognise");
    expect(() =>
      prepareImport(fixture("not-openapi.yaml"), "app.yaml"),
    ).toThrow("This YAML isn't an OpenAPI, Swagger or Insomnia document");
    expect(() => prepareImport(fixture("broken.yaml"), "x.yaml")).toThrow(
      "isn't valid JSON or YAML",
    );
    expect(() => prepareImport(fixture("openapi-4.json"))).toThrow(
      "OpenAPI 4.0.0 isn't supported",
    );
    expect(() => prepareImport("not json", "a.har")).toThrow(
      "This HAR file isn't valid JSON",
    );
    expect(() => prepareImport("_type: export\nx: [oops\n")).toThrow(
      "looks like an Insomnia export, but it isn't valid",
    );
    expect(() => prepareImport(fixture("insomnia-v3.json"))).toThrow(
      "format 3 isn't supported",
    );
    expect(() => prepareImport(fixture("backup-future.json"))).toThrow(
      "newer version",
    );
    expect(() =>
      prepareImport(JSON.stringify({ info: { schema: "v1" }, item: [] })),
    ).toThrow("Unsupported Postman schema");
  });

  it("refuses input over the size cap", () => {
    expect(() => prepareImport("x".repeat(MAX_IMPORT_BYTES + 1))).toThrow(
      "too big",
    );
  });
});
