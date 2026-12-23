import { describe, expect, it } from "vitest";
import { parse } from "yaml";
import type { CollectionFolder, CollectionNode, RequestDraft } from "../types";
import { fixture } from "./__fixtures__/read";
import { fromInsomnia, isInsomnia } from "./insomnia";

const pairs = (rows: { key: string; value: string; enabled: boolean }[]) =>
  rows.map((r) => [r.key, r.value, r.enabled]);

function requests(nodes: CollectionNode[]): Record<string, RequestDraft> {
  const out: Record<string, RequestDraft> = {};
  const walk = (list: CollectionNode[]) => {
    for (const n of list) {
      if (n.type === "folder") walk(n.children);
      else out[n.request.name] = n.request;
    }
  };
  walk(nodes);
  return out;
}

const outline = (nodes: CollectionNode[]): unknown[] =>
  nodes.map((n) =>
    n.type === "folder" ? { [n.name]: outline(n.children) } : n.request.name,
  );

describe("Insomnia v4 export", () => {
  const result = fromInsomnia(JSON.parse(fixture("insomnia-v4.json")));
  const byName = requests(result.collections[0].children);

  it("turns request groups into folders, in Insomnia's order", () => {
    expect(result.collections).toHaveLength(1);
    expect(result.collections[0].name).toBe("Shop");
    expect(outline(result.collections[0].children)).toEqual([
      { Users: [{ Admin: ["Create user"] }, "List users"] },
      "Log in",
      "Upload",
      "Query",
      "Binary",
    ]);
  });

  it("converts templates and query parameters", () => {
    const list = byName["List users"];
    expect(list.url).toBe("{{baseUrl}}/users?active=true&limit={{pageSize}}");
    expect(pairs(list.params)).toEqual([
      ["active", "true", true],
      ["limit", "{{pageSize}}", true],
      ["debug", "1", false],
    ]);
    expect(pairs(list.headers)).toEqual([
      ["X-Trace", "{{trace}}", true],
      ["X-Off", "1", false],
    ]);
    expect(JSON.parse(byName["Create user"].body.raw)).toEqual({
      name: "{{defaultName}}",
    });
  });

  it("maps auth and bodies", () => {
    expect(byName["List users"].auth).toEqual({
      type: "bearer",
      token: "{{token}}",
    });
    expect(byName["Create user"].auth).toEqual({
      type: "basic",
      username: "{{api.user}}",
      password: "{% prompt 'Password' %}",
    });
    expect(byName["Log in"].auth).toEqual({
      type: "apikey",
      key: "api_key",
      value: "{{apiKey}}",
      addTo: "query",
    });
    expect(pairs(byName["Log in"].body.urlencoded)).toEqual([
      ["user", "ada", true],
      ["remember", "1", false],
    ]);
    const upload = byName.Upload;
    expect(upload.body.mode).toBe("form-data");
    expect(pairs(upload.body.formData)).toEqual([["note", "hi", true]]);
    expect(upload.headers).toEqual([]);
    expect(upload.auth).toEqual({ type: "none" });
    expect(byName.Query.auth).toEqual({ type: "none" });
    expect(byName.Query.body).toMatchObject({
      mode: "graphql",
      graphql: { query: "{ me { id } }", variables: "" },
    });
    expect(byName.Binary).toMatchObject({ method: "GET" });
    expect(byName.Binary.body.mode).toBe("none");
  });

  it("merges the base environment into each sub-environment", () => {
    expect(
      result.environments.map((e) => [
        e.name,
        Object.fromEntries(e.variables.map((v) => [v.key, v.value])),
      ]),
    ).toEqual([
      [
        "Dev",
        {
          baseUrl: "http://localhost:3000",
          pageSize: "20",
          "api.user": "admin",
          token: "dev-token",
        },
      ],
      [
        "Production",
        {
          baseUrl: "https://shop.example.com",
          pageSize: "20",
          "api.user": "admin",
          token: "",
        },
      ],
    ]);
  });

  it("warns about what it left out", () => {
    expect(result.warnings).toEqual([
      '"Upload": 1 file field(s) were left out.',
      '"Upload": auth type "oauth2" isn\'t supported, so it was set to No Auth.',
      '"Binary": method PROPFIND isn\'t supported, so it was changed to GET.',
      '"Binary": the file body was left out.',
      "1 WebSocket request(s) were skipped, because they aren't supported.",
      "1 folder environment(s) were left out; only workspace environments are imported.",
      "The design document (API spec) was left out. Import it on its own as an OpenAPI file.",
      "1 value(s) use Insomnia template tags ({% ... %}), which were kept as text. Replace them with values or {{variables}}.",
    ]);
  });

  it("handles exports without a workspace or sub-environments", () => {
    const r = fromInsomnia({
      _type: "export",
      __export_format: 4,
      resources: [
        {
          _id: "req_1",
          _type: "request",
          parentId: "",
          name: "",
          url: "https://x.test",
          authentication: { type: "bearer", prefix: "Token", token: "t" },
          body: { mimeType: "text/xml", text: "<a/>" },
        },
      ],
    });
    expect(r.collections[0].name).toBe("Insomnia import");
    const only = requests(r.collections[0].children)["Untitled request"];
    expect(only.body).toMatchObject({ raw: "<a/>", rawLanguage: "xml" });
    expect(r.warnings).toEqual([
      '"Untitled request": the token prefix "Token" was changed to Bearer.',
    ]);
    const withBase = fromInsomnia({
      _type: "export",
      __export_format: 4,
      resources: [
        { _id: "w", _type: "workspace", name: "W" },
        { _id: "e", _type: "environment", parentId: "w", data: { a: 1 } },
        { _id: "d", _type: "workspace", name: "Spec", scope: "design" },
      ],
    });
    expect(withBase.collections.map((c) => c.name)).toEqual(["W"]);
    expect(withBase.environments).toEqual([
      {
        name: "W",
        variables: [expect.objectContaining({ key: "a", value: "1" })],
      },
    ]);
  });
});

describe("Insomnia v5 YAML", () => {
  it("imports collections and environments", () => {
    const result = fromInsomnia(parse(fixture("insomnia-v5.yaml")));
    const c: CollectionFolder = result.collections[0];
    expect(c.name).toBe("Notes API");
    expect(outline(c.children)).toEqual([
      { Notes: ["List notes", "Add note"] },
      "Health",
    ]);
    const byName = requests(c.children);
    expect(byName["List notes"].url).toBe("{{baseUrl}}/notes?q=milk");
    expect(byName["Add note"].auth).toEqual({
      type: "bearer",
      token: "{{token}}",
    });
    expect(byName.Health.method).toBe("GET");
    expect(result.environments).toEqual([
      {
        name: "Local",
        variables: [
          expect.objectContaining({
            key: "baseUrl",
            value: "http://localhost:4000",
          }),
          expect.objectContaining({ key: "token", value: "local-token" }),
        ],
      },
    ]);
    expect(result.warnings).toEqual([
      "1 item(s) that aren't HTTP requests were skipped.",
    ]);
  });

  it("rejects other Insomnia files and old exports", () => {
    expect(isInsomnia([])).toBe(false);
    expect(() => fromInsomnia({ hello: 1 })).toThrow("isn't an Insomnia");
    expect(() => fromInsomnia(parse(fixture("insomnia-v5-env.yaml")))).toThrow(
      "isn't a collection",
    );
    expect(() => fromInsomnia(JSON.parse(fixture("insomnia-v3.json")))).toThrow(
      "format 3 isn't supported",
    );
    const noEnv = fromInsomnia({
      type: "collection.insomnia.rest/5.0",
      collection: "nope",
    });
    expect(noEnv.collections[0]).toMatchObject({
      name: "Insomnia import",
      children: [],
    });
    expect(noEnv.environments).toEqual([]);
  });
});

describe("Digest and AWS auth (#53)", () => {
  const imported = (authentication: Record<string, string>) => {
    const result = fromInsomnia({
      _type: "export",
      __export_format: 4,
      resources: [
        { _id: "wrk_1", _type: "workspace", name: "W" },
        {
          _id: "req_1",
          _type: "request",
          parentId: "wrk_1",
          name: "R",
          method: "GET",
          url: "https://a.test",
          authentication,
        },
      ],
    });
    return requests(result.collections[0].children).R.auth;
  };

  it("maps oauth1 and ntlm (#142)", () => {
    expect(
      imported({
        type: "oauth1",
        consumerKey: "ck",
        consumerSecret: "cs",
        tokenKey: "tk",
        tokenSecret: "ts",
        signatureMethod: "HMAC-SHA256",
      }),
    ).toEqual({
      type: "oauth1",
      consumerKey: "ck",
      consumerSecret: "cs",
      token: "tk",
      tokenSecret: "ts",
      signatureMethod: "HMAC-SHA256",
      callback: "",
      verifier: "",
      realm: "",
      addTo: "header",
    });
    expect(imported({ type: "ntlm", username: "ann", password: "pw" })).toEqual(
      {
        type: "ntlm",
        username: "ann",
        password: "pw",
        domain: "",
        workstation: "",
      },
    );
  });

  it("maps digest and iam", () => {
    expect(
      imported({ type: "digest", username: "ada", password: "pw" }),
    ).toEqual({ type: "digest", username: "ada", password: "pw" });
    expect(
      imported({
        type: "iam",
        accessKeyId: "AK",
        secretAccessKey: "SK",
        region: "eu-west-1",
        service: "s3",
      }),
    ).toEqual({
      type: "awsv4",
      accessKey: "AK",
      secretKey: "SK",
      sessionToken: "",
      region: "eu-west-1",
      service: "s3",
    });
  });
});
