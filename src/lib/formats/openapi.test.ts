import { describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import type {
  CollectionFolder,
  CollectionNode,
  CollectionRequest,
  RequestDraft,
} from "../types";
import { newRequest } from "../utils";
import { fixture } from "./__fixtures__/read";
import { fromOpenApi, isOpenApi, toOpenApi } from "./openapi";

const load = (name: string) => {
  const text = fixture(name);
  return fromOpenApi(name.endsWith(".json") ? JSON.parse(text) : parse(text));
};

/** Requests by name, wherever they are in the tree. */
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

const pairs = (rows: { key: string; value: string; enabled: boolean }[]) =>
  rows.map((r) => [r.key, r.value, r.enabled]);

const vars = (r: ReturnType<typeof fromOpenApi>) =>
  Object.fromEntries(r.environment.variables.map((v) => [v.key, v.value]));

describe("fromOpenApi: OpenAPI 3.0 (YAML petstore)", () => {
  const result = load("petstore-3.0.yaml");
  const byName = requests(result.collection.children);

  it("makes one collection with a folder per tag, untagged at the root", () => {
    expect(result.version).toBe("OpenAPI 3.0.3");
    expect(result.collection.name).toBe("Swagger Petstore");
    const top = result.collection.children.map((c) =>
      c.type === "folder" ? `[${c.name}]` : c.request.name,
    );
    expect(top).toEqual(["[pets]", "[store]", "health"]);
    expect(Object.keys(byName)).toEqual([
      "List all pets",
      "createPet",
      "Info for a specific pet",
      "Delete a pet",
      "Upload a photo",
      "Place an order",
      "health",
    ]);
    // Saved requests point at their nodes.
    const first = (result.collection.children[0] as CollectionFolder)
      .children[0] as CollectionRequest;
    expect(first.request.savedId).toBe(first.id);
  });

  it("puts the first server, with variables resolved, in baseUrl", () => {
    expect(result.environment.name).toBe("Swagger Petstore");
    expect(vars(result)).toEqual({
      baseUrl: "https://petstore.example.com/v1",
      petId: "42",
      bearerToken: "",
      apiKey: "",
      username: "",
      password: "",
    });
  });

  it("reads query, header and path parameters (incl. path-level ones)", () => {
    const list = byName["List all pets"];
    expect(list.url).toBe("{{baseUrl}}/pets?status=available");
    expect(pairs(list.params)).toEqual([
      ["limit", "20", false],
      ["status", "available", true],
    ]);
    expect(pairs(list.headers)).toEqual([
      ["X-Request-Id", "00000000-0000-0000-0000-000000000000", false],
    ]);
    expect(byName["Info for a specific pet"].url).toBe(
      "{{baseUrl}}/pets/{{petId}}",
    );
    expect(byName["Upload a photo"].url).toBe(
      "{{baseUrl}}/pets/{{petId}}/photo",
    );
  });

  it("builds bodies from schemas, skipping readOnly and recursion", () => {
    const create = byName.createPet;
    expect(create.method).toBe("POST");
    expect(create.body.mode).toBe("raw");
    expect(create.body.rawLanguage).toBe("json");
    expect(JSON.parse(create.body.raw)).toEqual({
      name: "Rex",
      tag: "string",
      born: "2024-01-01",
      owner: { email: "user@example.com", pets: [] },
    });
    expect(byName["Upload a photo"].body.mode).toBe("form-data");
    expect(pairs(byName["Upload a photo"].body.formData)).toEqual([
      ["caption", "Sleeping", true],
      ["tag", "string", false],
      ["file", "", false],
    ]);
    // File fields become file rows to fill in (#27).
    expect(byName["Upload a photo"].body.formData[2].type).toBe("file");
    expect(pairs(byName["Place an order"].body.urlencoded)).toEqual([
      ["petId", "0", true],
      ["quantity", "2", true],
    ]);
  });

  it("maps security schemes to auth with placeholders", () => {
    expect(byName["List all pets"].auth).toEqual({
      type: "bearer",
      token: "{{bearerToken}}",
    });
    expect(byName["Delete a pet"].auth).toEqual({
      type: "apikey",
      key: "X-API-Key",
      value: "{{apiKey}}",
      addTo: "header",
    });
    expect(byName.health.auth).toEqual({
      type: "basic",
      username: "{{username}}",
      password: "{{password}}",
    });
    // security: [] turns auth off.
    expect(byName["Place an order"].auth).toEqual({ type: "none" });
  });

  it("warns about what it left out", () => {
    expect(result.warnings).toEqual([
      "The API lists 2 servers; baseUrl was set to the first, https://petstore.example.com/v1.",
      '"List all pets": cookie parameter "session" was left out.',
      '"Upload a photo": choose a file for field "file" before sending.',
      "TRACE /health was left out, because TRACE isn't supported.",
    ]);
  });
});

describe("fromOpenApi: OpenAPI 3.1 (JSON)", () => {
  const result = load("sample-3.1.json");
  const byName = requests(result.collection.children);

  it("handles 3.1 schemas, named examples and vendor media types", () => {
    expect(result.version).toBe("OpenAPI 3.1.0");
    expect(vars(result).baseUrl).toBe("https://notes.example.com/api");
    const list = byName["GET /notes"];
    expect(list.url).toBe("{{baseUrl}}/notes?tags=work&q=milk");
    // An optional-auth alternative ({}) is skipped for the real one.
    expect(list.auth).toMatchObject({ type: "apikey", addTo: "query" });
    const create = byName.createNote;
    expect(JSON.parse(create.body.raw)).toEqual({
      title: "Shopping",
      done: false,
    });
    expect(pairs(create.headers)).toEqual([
      ["Content-Type", "application/vnd.notes+json", true],
    ]);
    expect(create.auth).toEqual({ type: "bearer", token: "{{accessToken}}" });
    expect(byName["PATCH /notes/{id}"].body).toMatchObject({
      mode: "raw",
      raw: "hello",
      rawLanguage: "text",
    });
    expect(byName["PUT /notes/{id}"].body).toMatchObject({
      mode: "raw",
      raw: "",
      rawLanguage: "xml",
    });
  });

  it("never follows remote refs, and warns", () => {
    expect(result.warnings).toEqual([
      "Webhooks were left out; only paths are imported.",
      'References to other files (like "other.yaml#/components/parameters/Page") aren\'t followed, so those parts were left empty.',
      '"oauth" uses OAuth 2.0, so it was set up as a bearer token ({{accessToken}}). Get a token and put it in the environment.',
      '"PUT /notes/{id}": an XML example body couldn\'t be made from the schema.',
      'API key "cookieKey" is sent in a cookie, which isn\'t supported, so it was left out.',
      'Security scheme "missing" isn\'t defined, so it was left out.',
    ]);
  });
});

describe("fromOpenApi: Swagger 2.0", () => {
  const result = load("swagger-2.0.json");
  const byName = requests(result.collection.children);

  it("reads host, basePath, body and form parameters", () => {
    expect(result.version).toBe("Swagger 2.0");
    expect(vars(result)).toEqual({
      baseUrl: "https://legacy.example.com/api",
      id: "7",
      apiKey: "",
      username: "",
      password: "",
    });
    expect(JSON.parse(byName["Create user"].body.raw)).toEqual({
      createdAt: "2024-01-01T00:00:00Z",
      name: "Ada",
      admin: true,
    });
    expect(byName["Get user"].url).toBe("{{baseUrl}}/users/{{id}}");
    expect(pairs(byName["Get user"].params)).toEqual([
      ["fields", "all", false],
    ]);
    expect(byName["Get user"].auth.type).toBe("basic");
    expect(byName["Log in"].body.mode).toBe("urlencoded");
    expect(pairs(byName["Log in"].body.urlencoded)).toEqual([
      ["username", "", true],
      ["password", "", true],
    ]);
    expect(byName["Log in"].auth).toMatchObject({
      type: "apikey",
      key: "token",
      addTo: "query",
    });
    expect(byName["Upload avatar"].body.mode).toBe("form-data");
    expect(result.warnings).toEqual([
      '"Upload avatar": choose a file for field "file" before sending.',
    ]);
  });

  it("accepts an unquoted YAML version number", () => {
    const r = fromOpenApi(
      parse("swagger: 2.0\ninfo: {title: T}\nhost: h.test\npaths: {}"),
    );
    expect(r.version).toBe("Swagger 2.0");
    expect(vars(r).baseUrl).toBe("https://h.test");
  });

  it("copes with a missing host", () => {
    const r = fromOpenApi({
      swagger: "2.0",
      info: { title: "" },
      basePath: "/v2/",
      paths: {},
    });
    expect(r.collection.name).toBe("Imported API");
    expect(vars(r).baseUrl).toBe("/v2");
    expect(r.warnings[0]).toContain('no "host"');
  });
});

describe("fromOpenApi: $ref cycles and bad input", () => {
  it("stops at reference cycles", () => {
    const result = load("ref-cycle.yaml");
    const byName = requests(result.collection.children);
    expect(Object.keys(byName)).toEqual(["POST /node", "GET /self"]);
    expect(JSON.parse(byName["POST /node"].body.raw)).toEqual({
      value: "string",
    });
    expect(result.warnings).toEqual([
      'Reference "#/paths/~1loop" leads back to itself, so it was left out.',
      'Reference "#/components/schemas/Alias" leads back to itself, so it was left out.',
      'Reference "#/components/parameters/Self" leads back to itself, so it was left out.',
      'Reference "#/components/parameters/Missing" wasn\'t found.',
    ]);
  });

  it("warns about empty documents and relative servers", () => {
    const r = fromOpenApi({
      openapi: "3.0.0",
      info: { title: "Empty" },
      servers: [{ url: "/api/" }],
    });
    expect(r.collection.children).toEqual([]);
    expect(r.warnings).toEqual([
      'The server URL "/api" is relative, so set baseUrl to the full address in the new environment.',
      "The API has no paths, so the collection is empty.",
    ]);
    expect(
      fromOpenApi({ openapi: "3.0.0", info: {}, paths: {} }).warnings[0],
    ).toContain("no servers");
  });

  it("rejects documents it can't read", () => {
    expect(isOpenApi([])).toBe(false);
    expect(() => fromOpenApi({ info: {} })).toThrow("isn't an OpenAPI");
    expect(() => fromOpenApi(JSON.parse(fixture("openapi-4.json")))).toThrow(
      "OpenAPI 4.0.0 isn't supported",
    );
    expect(() => fromOpenApi({ swagger: "1.2" })).toThrow(
      "Swagger 1.2 isn't supported",
    );
  });
});

describe("toOpenApi", () => {
  const base = newRequest();
  const req = (id: string, r: Partial<RequestDraft>): CollectionRequest => ({
    id,
    type: "request",
    request: newRequest({ ...r, savedId: id }),
  });
  const row = (key: string, value: string, enabled = true) => ({
    id: key,
    key,
    value,
    enabled,
  });

  const collection: CollectionFolder = {
    id: "c",
    type: "folder",
    name: "Shop API",
    children: [
      {
        id: "f",
        type: "folder",
        name: "Orders",
        children: [
          req("r1", {
            name: "List orders",
            url: "{{baseUrl}}/orders?limit=10",
            params: [row("limit", "10"), row("debug", "1", false)],
            headers: [row("X-Trace", "abc"), row("Accept", "application/json")],
            auth: { type: "bearer", token: "{{token}}" },
          }),
          req("r2", {
            name: "Create order",
            method: "POST",
            url: "{{baseUrl}}/orders/{{orderId}}/items",
            auth: { type: "apikey", key: "X-Key", value: "k", addTo: "header" },
            body: {
              ...base.body,
              mode: "raw",
              raw: '{"sku":"tea","qty":2,"gift":false,"price":1.5,"tags":["a"]}',
              rawLanguage: "json",
            },
          }),
        ],
      },
      req("r3", {
        name: "Login",
        method: "POST",
        url: "{{baseUrl}}/login",
        auth: { type: "basic", username: "u", password: "p" },
        body: {
          ...base.body,
          mode: "urlencoded",
          urlencoded: [row("user", "ada"), row("", "")],
        },
      }),
      req("r4", {
        name: "Upload",
        method: "PUT",
        url: "{{baseUrl}}/files/:name",
        body: {
          ...base.body,
          mode: "form-data",
          formData: [row("note", "hi")],
        },
      }),
      req("r5", {
        name: "Status",
        url: "https://status.example.com/ping",
      }),
      req("r6", {
        name: "Echo XML",
        method: "POST",
        url: "{{baseUrl}}/xml",
        body: { ...base.body, mode: "raw", raw: "<a/>", rawLanguage: "xml" },
      }),
      req("r7", {
        name: "Echo text",
        method: "POST",
        url: "{{baseUrl}}/text",
        body: {
          ...base.body,
          mode: "raw",
          raw: "{not json",
          rawLanguage: "json",
        },
      }),
      req("r8", { name: "Orders again", url: "{{baseUrl}}/orders" }),
      req("r9", { name: "Relative", url: "relative/path" }),
    ],
  };

  it("builds a basic OpenAPI 3.0 document", () => {
    const { doc, warnings } = toOpenApi(collection, {
      baseUrl: "https://shop.example.com",
      orderId: "7",
    });
    expect(doc).toMatchObject({
      openapi: "3.0.3",
      info: { title: "Shop API", version: "1.0.0" },
      servers: [
        {
          url: "{baseUrl}",
          variables: { baseUrl: { default: "https://shop.example.com" } },
        },
      ],
      tags: [{ name: "Orders" }],
      components: {
        securitySchemes: {
          bearerAuth: { type: "http", scheme: "bearer" },
          basicAuth: { type: "http", scheme: "basic" },
          "apiKey_header_X-Key": {
            type: "apiKey",
            in: "header",
            name: "X-Key",
          },
        },
      },
    });
    const paths = JSON.parse(JSON.stringify(doc.paths));
    expect(Object.keys(paths)).toEqual([
      "/orders",
      "/orders/{orderId}/items",
      "/login",
      "/files/{name}",
      "/ping",
      "/xml",
      "/text",
      "/relative/path",
    ]);
    expect(paths["/orders"].get).toMatchObject({
      operationId: "List_orders",
      summary: "List orders",
      tags: ["Orders"],
      security: [{ bearerAuth: [] }],
      parameters: [
        { name: "limit", in: "query", required: true, example: "10" },
        { name: "debug", in: "query", required: false, example: "1" },
        { name: "X-Trace", in: "header", required: true, example: "abc" },
      ],
    });
    const create = paths["/orders/{orderId}/items"].post;
    expect(create.parameters[0]).toMatchObject({
      name: "orderId",
      in: "path",
      required: true,
      example: "7",
    });
    expect(create.requestBody.content["application/json"]).toEqual({
      schema: {
        type: "object",
        properties: {
          sku: { type: "string" },
          qty: { type: "integer" },
          gift: { type: "boolean" },
          price: { type: "number" },
          tags: { type: "array", items: { type: "string" } },
        },
      },
      example: { sku: "tea", qty: 2, gift: false, price: 1.5, tags: ["a"] },
    });
    expect(
      paths["/login"].post.requestBody.content[
        "application/x-www-form-urlencoded"
      ].example,
    ).toEqual({ user: "ada" });
    expect(paths["/files/{name}"].put.parameters[0].name).toBe("name");
    expect(
      paths["/files/{name}"].put.requestBody.content["multipart/form-data"],
    ).toBeDefined();
    expect(paths["/ping"].get.servers).toEqual([
      { url: "https://status.example.com" },
    ]);
    expect(
      paths["/xml"].post.requestBody.content["application/xml"].example,
    ).toBe("<a/>");
    expect(
      paths["/text"].post.requestBody.content["application/json"].example,
    ).toBe("{not json");
    expect(paths["/relative/path"].get.servers).toEqual([{ url: "/" }]);
    expect(warnings).toEqual([
      '"Orders again" was left out: GET /orders is already used by another request.',
    ]);
  });

  it("gives operations unique ids and defaults the server", () => {
    const { doc } = toOpenApi({
      id: "c",
      type: "folder",
      name: "",
      children: [
        req("a", { name: "Same", url: "{{host}}/a" }),
        req("b", { name: "Same", url: "{{host}}/b" }),
        req("c", { name: "!!", method: "DELETE", url: "{{host}}/c" }),
      ],
    });
    const paths = JSON.parse(JSON.stringify(doc.paths));
    expect(paths["/a"].get.operationId).toBe("Same");
    expect(paths["/b"].get.operationId).toBe("Same_2");
    expect(paths["/c"].delete.operationId).toBe("delete");
    expect(doc.info).toEqual({ title: "API", version: "1.0.0" });
    expect(doc.servers).toEqual([
      { url: "{host}", variables: { host: { default: "http://localhost" } } },
    ]);
    expect(doc.tags).toBeUndefined();
    expect(doc.components).toBeUndefined();
  });

  it("exports the auth that Inherit requests would use (#54)", () => {
    const { doc } = toOpenApi({
      id: "c",
      type: "folder",
      name: "C",
      auth: { type: "bearer", token: "{{t}}" },
      children: [
        req("a", { url: "https://x.test/a", auth: { type: "inherit" } }),
      ],
    });
    const paths = JSON.parse(JSON.stringify(doc.paths));
    expect(paths["/a"].get.security).toEqual([{ bearerAuth: [] }]);
    expect(JSON.parse(JSON.stringify(doc.components))).toEqual({
      securitySchemes: {
        bearerAuth: { type: "http", scheme: "bearer" },
      },
    });
  });

  it("round-trips through YAML and back in", () => {
    const { doc } = toOpenApi(collection, {
      baseUrl: "https://shop.example.com",
    });
    const back = fromOpenApi(parse(stringify(doc)));
    const before = requests(collection.children);
    const after = requests(back.collection.children);
    expect(back.collection.name).toBe("Shop API");
    expect(vars(back).baseUrl).toBe("https://shop.example.com");
    expect(back.collection.children[0]).toMatchObject({
      type: "folder",
      name: "Orders",
    });

    const list = after["List orders"];
    expect(list.url).toBe("{{baseUrl}}/orders?limit=10");
    expect(pairs(list.params)).toEqual(pairs(before["List orders"].params));
    expect(pairs(list.headers)).toEqual([["X-Trace", "abc", true]]);
    expect(list.auth).toEqual({ type: "bearer", token: "{{bearerToken}}" });

    const create = after["Create order"];
    expect(create.method).toBe("POST");
    expect(create.url).toBe("{{baseUrl}}/orders/{{orderId}}/items");
    expect(JSON.parse(create.body.raw)).toEqual(
      JSON.parse(before["Create order"].body.raw),
    );
    expect(create.auth).toEqual({
      type: "apikey",
      key: "X-Key",
      value: "{{apiKey}}",
      addTo: "header",
    });
    expect(pairs(after.Login.body.urlencoded)).toEqual([["user", "ada", true]]);
    expect(after.Login.auth.type).toBe("basic");
    expect(after.Upload.url).toBe("{{baseUrl}}/files/{{name}}");
    expect(pairs(after.Upload.body.formData)).toEqual([["note", "hi", true]]);
    expect(after["Echo XML"].body).toMatchObject({
      raw: "<a/>",
      rawLanguage: "xml",
    });
  });
});

describe("Digest auth (#53)", () => {
  it("is imported from, and exported to, an http digest scheme", () => {
    const { collection } = fromOpenApi({
      openapi: "3.0.3",
      info: { title: "T", version: "1" },
      security: [{ d: [] }],
      components: {
        securitySchemes: { d: { type: "http", scheme: "digest" } },
      },
      paths: { "/a": { get: { responses: {} } } },
    });
    const [request] = Object.values(requests(collection.children));
    expect([request.auth.type, collection.auth?.type]).toContain("digest");

    const { doc } = toOpenApi({
      id: "c",
      type: "folder",
      name: "C",
      children: [
        {
          id: "r",
          type: "request",
          request: newRequest({
            url: "https://a.test/a",
            auth: { type: "digest", username: "u", password: "p" },
          }),
        },
      ],
    });
    expect(JSON.stringify(doc)).toContain('"scheme":"digest"');
  });
});
