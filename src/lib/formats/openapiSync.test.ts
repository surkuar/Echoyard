import { describe, expect, it } from "vitest";
import { flattenRequests } from "../tree";
import type { CollectionFolder, RequestDraft } from "../types";
import { newRequest } from "../utils";
import { prepareImport } from "./detect";
import {
  applySync,
  defaultChoice,
  missingVariables,
  planSync,
} from "./openapiSync";

type Doc = Record<string, unknown>;

const doc = (paths: Doc, more: Doc = {}): string =>
  JSON.stringify({
    openapi: "3.0.3",
    info: { title: "API", version: "1" },
    servers: [{ url: "https://api.test" }],
    paths,
    components: {
      securitySchemes: {
        bearer: { type: "http", scheme: "bearer" },
        key: { type: "apiKey", in: "header", name: "X-Key" },
        newKey: { type: "apiKey", in: "query", name: "key" },
      },
    },
    ...more,
  });

const load = (text: string, schemaAssertions = false) => {
  const plan = prepareImport(text, "api.json", { schemaAssertions });
  if (plan.format !== "openapi") throw new Error("not OpenAPI");
  return plan;
};

const q = (name: string, required = false) => ({
  name,
  in: "query",
  required,
  schema: { type: "string", example: `${name}!` },
});
const json = (properties: Doc, more: Doc = {}) => ({
  requestBody: {
    content: {
      "application/json": { schema: { type: "object", properties }, ...more },
    },
  },
});
const text = { type: "string" };

const only = (c: CollectionFolder) => flattenRequests(c.children)[0].node;

/** Import `before`, let the user edit its one request, then sync `after`. */
function sync(
  before: Doc,
  after: Doc,
  edit: (r: RequestDraft) => Partial<RequestDraft> = () => ({}),
  assertions = false,
) {
  const { collection } = load(doc(before), assertions);
  const node = only(collection);
  node.request = { ...node.request, ...edit(node.request) };
  const spec = load(doc(after), assertions);
  const plan = planSync(collection, spec);
  const synced = applySync(
    collection,
    plan,
    defaultChoice(plan),
    spec.collection.source!,
  );
  return {
    plan,
    synced,
    request: only(synced).request,
    changes: plan.changed[0]?.changes ?? [],
    notes: plan.changed[0]?.notes ?? [],
    again: planSync(synced, load(doc(after), assertions)),
  };
}

const get = (op: Doc, path = "/users") => ({ [path]: { get: op } });
const post = (op: Doc) => ({ "/users": { post: op } });

describe("planSync", () => {
  it("finds nothing when the spec is the same", () => {
    const op = post({
      parameters: [q("a")],
      security: [{ bearer: [] }],
      ...json({ name: text, tags: { type: "array", items: text } }),
    });
    const { plan } = sync(op, op);
    expect(plan.changed).toEqual([]);
    expect(plan.added).toEqual([]);
    expect(plan.removed).toEqual([]);
  });

  it("notes the source on the collection", () => {
    const { source } = load(doc(get({}))).collection;
    expect(source).toMatchObject({
      file: "api.json",
      operations: ["GET /users"],
    });
  });

  it("lists added and removed operations, and keeps removed ones", () => {
    const { plan, synced } = sync(get({ summary: "Old" }), {
      "/orders": { get: { summary: "Orders", tags: ["shop"] } },
    });
    expect(plan.added).toMatchObject([
      { operation: "GET /orders", folder: "shop", known: false },
    ]);
    expect(plan.removed).toMatchObject([{ operation: "GET /users" }]);
    expect(flattenRequests(synced.children).map((r) => r.node.request.name)) //
      .toEqual(["Old", "Orders"]);
    expect(flattenRequests(synced.children)[1].path).toEqual(["shop"]);
  });

  it("deletes a removed operation when chosen, and fills existing folders", () => {
    const { collection } = load(
      doc({ "/a": { get: { tags: ["t"] } }, "/b": { get: { tags: ["t"] } } }),
    );
    const spec = load(
      doc({ "/a": { get: { tags: ["t"] } }, "/c": { get: { tags: ["t"] } } }),
    );
    const plan = planSync(collection, spec);
    const synced = applySync(
      collection,
      plan,
      new Set([...plan.added, ...plan.removed].map((x) => x.id)),
      spec.collection.source!,
    );
    expect(synced.children).toHaveLength(1);
    expect(synced.id).toBe(collection.id);
    expect(flattenRequests(synced.children).map((r) => r.node.request.name)) //
      .toEqual(["GET /a", "GET /c"]);
  });

  it("doesn't suggest an operation the user deleted", () => {
    const { collection } = load(doc({ "/a": { get: {} }, "/b": { get: {} } }));
    collection.children.pop();
    const plan = planSync(
      collection,
      load(doc({ "/a": { get: {} }, "/b": { get: {} } })),
    );
    expect(plan.added).toMatchObject([{ operation: "GET /b", known: true }]);
    expect(defaultChoice(plan).size).toBe(0);
  });

  it("ignores requests the user made", () => {
    const { collection } = load(doc(get({})));
    collection.children.push({
      id: "mine",
      type: "request",
      request: newRequest({ url: "{{baseUrl}}/mine" }),
    });
    const plan = planSync(collection, load(doc(get({}))));
    expect(plan.removed).toEqual([]);
    expect(plan.changed).toEqual([]);
  });

  it("leaves what isn't chosen to be offered again", () => {
    const { collection } = load(doc(get({})));
    const spec = load(doc(get({ parameters: [q("new")] })));
    const plan = planSync(collection, spec);
    const synced = applySync(
      collection,
      plan,
      new Set(),
      spec.collection.source!,
    );
    expect(only(synced).request).toEqual(only(collection).request);
    expect(planSync(synced, spec).changed).toHaveLength(1);
  });
});

describe("params and headers", () => {
  it("adds and removes only what the spec changed", () => {
    const { request, changes, again } = sync(
      get({ parameters: [q("keep", true), q("gone", true), q("dropped")] }),
      get({
        parameters: [
          q("keep", true),
          q("dropped"),
          q("page", true),
          q("size"),
          { name: "X-Trace", in: "header", required: true, schema: text },
        ],
      }),
      (r) => ({
        params: [
          { ...r.params[0], value: "mine" },
          r.params[1],
          { id: "x", key: "extra", value: "1", enabled: true },
        ],
        headers: [{ id: "h", key: "X-Mine", value: "1", enabled: true }],
        docs: "My notes",
        scripts: { pre: "1" },
      }),
    );
    expect(changes).toEqual([
      "Add query param page",
      "Add query param size (optional, turned off)",
      "Remove query param gone",
      "Add header X-Trace",
    ]);
    expect(request.url).toBe("{{baseUrl}}/users?keep=mine&extra=1&page=page!");
    expect(request.headers.map((h) => h.key)).toEqual(["X-Mine", "X-Trace"]);
    expect(request).toMatchObject({
      docs: "My notes",
      scripts: { pre: "1" },
    });
    expect(again.changed).toEqual([]);
  });
});

describe("path and method", () => {
  it("follows an operationId to a new path, keeping the base and ids", () => {
    const { request, changes, plan } = sync(
      get({ operationId: "u" }, "/users/{id}"),
      { "/v2/users/{id}/{part}": { post: { operationId: "u" } } },
      () => ({ url: "https://mine.test/api/users/42?x=1" }),
    );
    expect(changes).toEqual([
      "Change the method from GET to POST",
      "Change the path from /users/{id} to /v2/users/{id}/{part}",
    ]);
    expect(request.method).toBe("POST");
    expect(request.url).toBe("https://mine.test/api/v2/users/42/{{part}}?x=1");
    expect(plan.removed).toEqual([]);
  });

  it("keeps a URL and method the user changed, and says so", () => {
    const { request, notes, again } = sync(
      get({ operationId: "u" }),
      { "/people": { post: { operationId: "u" } } },
      () => ({ url: "{{baseUrl}}/other", method: "PUT" }),
    );
    expect(request).toMatchObject({ url: "{{baseUrl}}/other", method: "PUT" });
    expect(notes).toHaveLength(2);
    // Applied once, it isn't brought up again.
    expect(again.changed).toEqual([]);
  });

  it("matches a renamed path parameter by method and path", () => {
    const { changes } = sync(get({}, "/users/{id}"), get({}, "/users/{uid}"));
    expect(changes).toEqual([
      "Change the path from /users/{id} to /users/{uid}",
    ]);
  });

  it("doesn't trust an operationId used twice", () => {
    const { plan } = sync(get({ operationId: "u" }), {
      "/a": { get: { operationId: "u" } },
      "/b": { get: { operationId: "u" } },
    });
    expect(plan.removed).toHaveLength(1);
    expect(plan.added).toHaveLength(2);
  });
});

describe("auth", () => {
  const secured = (name?: string) =>
    get({ security: name ? [{ [name]: [] }] : [] });

  it("changes auth the user only filled in", () => {
    const { request, changes } = sync(
      secured("key"),
      secured("newKey"),
      (r) => ({ auth: { ...r.auth, value: "s3cret" } as RequestDraft["auth"] }),
    );
    expect(changes).toEqual([
      "Change auth from API key (header X-Key) to API key (query key)",
    ]);
    expect(request.auth).toEqual({
      type: "apikey",
      key: "key",
      addTo: "query",
      value: "s3cret",
    });
  });

  it("adds and removes auth", () => {
    expect(sync(secured(), secured("bearer")).request.auth.type).toBe("bearer");
    expect(sync(secured("bearer"), secured()).request.auth.type).toBe("none");
  });

  it("keeps auth the user replaced", () => {
    const { request, notes } = sync(secured("bearer"), secured("key"), () => ({
      auth: { type: "inherit" },
    }));
    expect(request.auth.type).toBe("inherit");
    expect(notes[0]).toContain("API key (header X-Key)");
  });
});

describe("bodies", () => {
  const raw = (r: RequestDraft, value: string) => ({
    body: { ...r.body, raw: value },
  });
  const address = (more: Doc) => ({
    type: "object",
    properties: { city: text, ...more },
  });

  it("merges JSON fields into an edited body", () => {
    const { request, changes, again } = sync(
      post(
        json({
          name: text,
          old: text,
          cut: text,
          address: address({}),
          items: { type: "array", items: address({}) },
        }),
      ),
      post(
        json({
          name: text,
          cut: text,
          age: { type: "integer", example: 7 },
          address: address({ zip: text }),
          items: { type: "array", items: address({ "a/b": text }) },
        }),
      ),
      (r) =>
        raw(
          r,
          '{\n    "name": "Ada {{n}}",\n    "old": 1,\n    "id": 12345678901234567890,\n    "n": {{count}},\n    "address": {"city": "Pune"},\n    "items": [{"city": "x"}, {"city": "y"}]\n}',
        ),
    );
    expect(changes).toEqual([
      "Add body field age",
      "Add body field address.zip",
      "Add body field items[].a/b",
      "Remove body field old",
    ]);
    // Big numbers, variables and the indent are as the user wrote them, and a
    // field they took out ("cut") isn't put back.
    expect(request.body.raw).toContain('\n    "id": 12345678901234567890,');
    expect(request.body.raw).toContain('"n": {{count}}');
    expect(request.body.raw).not.toContain("cut");
    expect(JSON.parse(request.body.raw.replace("{{count}}", "1"))).toEqual({
      name: "Ada {{n}}",
      id: 12345678901234567890,
      n: 1,
      age: 7,
      address: { city: "Pune", zip: "string" },
      items: [
        { city: "x", "a/b": "string" },
        { city: "y", "a/b": "string" },
      ],
    });
    expect(again.changed).toEqual([]);
  });

  it("sees a schema field that the spec's example leaves out", () => {
    const example = { example: { name: "Ada" } };
    const { request, changes } = sync(
      post(json({ name: text, hidden: text }, example)),
      post(json({ name: text, hidden: text, age: text }, example)),
    );
    expect(changes).toEqual(["Add body field age"]);
    expect(JSON.parse(request.body.raw)).toEqual({
      name: "Ada",
      age: "string",
    });
  });

  it("leaves a body that isn't JSON, with a note", () => {
    const { request, notes } = sync(
      post(json({ a: text })),
      post(json({ a: text, b: text })),
      (r) => raw(r, "{ nope"),
    );
    expect(request.body.raw).toBe("{ nope");
    expect(notes[0]).toContain("isn't valid JSON");
  });

  const form = (type: string, properties: Doc) =>
    post({
      requestBody: {
        content: { [type]: { schema: { type: "object", properties } } },
      },
    });

  it.each([
    ["multipart/form-data", "formData"],
    ["application/x-www-form-urlencoded", "urlencoded"],
  ] as const)("merges the fields of %s", (type, key) => {
    const { request, changes } = sync(
      form(type, { a: text, b: text }),
      form(type, { a: text, c: text }),
      (r) => ({
        body: {
          ...r.body,
          [key]: r.body[key].map((f) => ({ ...f, value: "mine" })),
        },
      }),
    );
    expect(changes).toEqual(["Add form field c", "Remove form field b"]);
    expect(request.body[key].map((f) => [f.key, f.value])).toEqual([
      ["a", "mine"],
      ["c", "string"],
    ]);
  });

  it("replaces a body of another type, or notes it when it is the user's", () => {
    const before = post(json({ a: text }));
    const after = form("application/x-www-form-urlencoded", { a: text });
    const { request, changes } = sync(before, after);
    expect(changes).toEqual([
      "Replace the body: application/json is now application/x-www-form-urlencoded",
    ]);
    expect(request.body.mode).toBe("urlencoded");
    const own = sync(before, after, (r) => ({
      body: { ...r.body, rawLanguage: "text" },
    }));
    expect(own.request.body.mode).toBe("raw");
    expect(own.notes).toHaveLength(1);
  });

  it("adds and removes a whole body", () => {
    const added = sync(post({}), post(json({ a: text })));
    expect(added.changes).toEqual(["Add a body (application/json)"]);
    expect(added.request.body.raw).toContain('"a"');
    const removed = sync(post(json({ a: text })), post({}));
    expect(removed.changes).toEqual(["Remove the body"]);
    expect(removed.request.body.mode).toBe("none");
  });

  it("follows a versioned JSON content type", () => {
    const typed = (v: string) =>
      form(`application/vnd.api.${v}+json`, { a: text });
    const { request, changes } = sync(typed("v1"), typed("v2"));
    expect(changes).toEqual([
      "Set header Content-Type to application/vnd.api.v2+json",
    ]);
    expect(request.headers.map((h) => h.value)).toEqual([
      "application/vnd.api.v2+json",
    ]);
    const plain = sync(typed("v1"), form("application/json", { a: text }));
    expect(plain.request.headers).toEqual([]);
  });
});

describe("schema assertions", () => {
  const returns = (properties?: Doc) =>
    get({
      responses: {
        200: {
          description: "ok",
          ...(properties
            ? {
                content: {
                  "application/json": {
                    schema: { type: "object", properties },
                  },
                },
              }
            : {}),
        },
      },
    });

  it("follow the spec, next to the user's own", () => {
    const { request, changes, again } = sync(
      returns({ a: text }),
      returns({ b: text }),
      (r) => ({
        assertions: [
          ...r.assertions!,
          {
            id: "s",
            enabled: true,
            target: "res.status",
            operator: "eq",
            expected: "200",
          },
        ],
      }),
      true,
    );
    expect(changes).toEqual(["Update the response schema assertion"]);
    expect(request.assertions).toHaveLength(2);
    expect(request.assertions![0].expected).toContain('"b"');
    expect(again.changed).toEqual([]);
  });

  it("stay when the user edited them, and come and go with the schema", () => {
    const edited = sync(
      returns({ a: text }),
      returns({ b: text }),
      (r) => ({ assertions: [{ ...r.assertions![0], expected: "{}" }] }),
      true,
    );
    expect(edited.request.assertions![0].expected).toBe("{}");
    expect(
      sync(returns({ a: text }), returns(), undefined, true).request.assertions,
    ).toEqual([]);
    expect(
      sync(returns(), returns({ a: text }), undefined, true).request.assertions,
    ).toHaveLength(1);
  });
});

describe("a collection that wasn't linked yet", () => {
  it("is matched by method and path, and only added to", () => {
    const collection: CollectionFolder = {
      id: "c",
      type: "folder",
      name: "Mine",
      children: [
        {
          id: "r",
          type: "request",
          request: newRequest({
            url: "https://api.test/users/{{userId}}?own=1",
            params: [{ id: "p", key: "own", value: "1", enabled: true }],
          }),
        },
      ],
    };
    const spec = load(
      doc(get({ parameters: [q("page", true)] }, "/users/{id}")),
    );
    const plan = planSync(collection, spec);
    expect(plan.added).toEqual([]);
    expect(plan.changed[0].changes).toEqual(["Add query param page"]);
    const synced = applySync(
      collection,
      plan,
      defaultChoice(plan),
      spec.collection.source!,
    );
    expect(only(synced).request.url).toBe(
      "https://api.test/users/{{userId}}?own=1&page=page!",
    );
    expect(only(synced).request.spec?.path).toBe("/users/{id}");
  });
});

it("names the new variables that aren't set anywhere", () => {
  const inPath = (...names: string[]) => ({
    parameters: names.map((name) => ({ name, in: "path", schema: text })),
  });
  const a = get(inPath("id"), "/a/{id}");
  const { collection } = load(doc(a));
  const spec = load(
    doc({ ...a, ...get(inPath("id", "order"), "/b/{id}/{order}") }),
  );
  const plan = planSync(collection, spec);
  const missing = (chosen: Set<string>) =>
    missingVariables(plan, chosen, spec.environment.variables, (n) =>
      ["baseUrl", "id"].includes(n),
    );
  expect(missing(defaultChoice(plan))).toEqual(["order"]);
  expect(missing(new Set())).toEqual([]);
});
