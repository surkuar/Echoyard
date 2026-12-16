import { describe, expect, it } from "vitest";
import { newCapture } from "./captures";
import {
  exampleFromResponse,
  exampleResponse,
  mockPath,
  routesFromExamples,
} from "./examples";
import { fromOpenApi } from "./formats/openapi";
import { fromPostman, toPostman } from "./formats/postman";
import { flattenRequests } from "./tree";
import type { CollectionFolder, ProxyResponse, RequestDraft } from "./types";
import { newRequest } from "./utils";
import { requestFromContent, requestToContent } from "./workspace/format";

const response: ProxyResponse = {
  ok: true,
  status: 201,
  statusText: "Created",
  headers: [
    ["Content-Type", "application/json"],
    ["Set-Cookie", "sid=secret"],
    ["X-A", "1"],
  ],
  cookies: [],
  body: '{"id":1}',
  bodyEncoding: "utf8",
  contentType: "application/json",
  sizeBytes: 8,
  timeMs: 3,
  url: "http://x",
};

const request = (patch: Partial<RequestDraft> = {}): RequestDraft =>
  newRequest({
    name: "Add pet",
    method: "POST",
    url: "{{baseUrl}}/pets/{{petId}}?full=1",
    examples: [exampleFromResponse(response, "Made")],
    ...patch,
  });

const collection = (...requests: RequestDraft[]): CollectionFolder => ({
  id: "c",
  type: "folder",
  name: "Pets",
  children: requests.map((r, i) => ({
    id: `r${i}`,
    type: "request",
    request: r,
  })),
});

/** An example without its generated id. */
const plain = (r: RequestDraft) => r.examples?.map((e) => ({ ...e, id: "" }));

const first = (c: CollectionFolder) => flattenRequests([c])[0].node.request;

describe("examples", () => {
  it("keeps the answer without cookies, and shows it again", () => {
    const example = request().examples![0];
    expect(example.headers.map(([k]) => k)).toEqual(["Content-Type", "X-A"]);
    expect(exampleResponse(example, "http://x")).toMatchObject({
      status: 201,
      contentType: "application/json",
      example: "Made",
    });
    expect(() =>
      exampleFromResponse({ ...response, bodyEncoding: "base64" }, ""),
    ).toThrow("text");
  });

  it("takes a mock path from a URL", () => {
    expect(mockPath("{{baseUrl}}/pets/{{petId}}?a=1")).toBe("/pets/:petId");
    expect(mockPath("https://api.example.com/v1/pets/:id")).toBe(
      "/v1/pets/:id",
    );
    expect(mockPath("localhost:3000/a")).toBe("/a");
    expect(mockPath("{{baseUrl}}")).toBe("/");
  });

  it("makes a route for each, keeping only the first of a kind on", () => {
    const routes = routesFromExamples(
      collection(request(), request({ name: "Again" })),
    );
    expect(routes.map((r) => [r.method, r.path, r.status, r.enabled])).toEqual([
      ["POST", "/pets/:petId", 201, true],
      ["POST", "/pets/:petId", 201, false],
    ]);
    expect(routes[0].headers.map((h) => h.key)).toEqual([
      "Content-Type",
      "X-A",
    ]);
  });

  it("survives a Postman export and import", () => {
    const back = first(
      fromPostman(toPostman(collection(request()))).collection,
    );
    expect(plain(back)).toEqual(plain(request()));
  });

  it("survives a workspace file, with capture rules", () => {
    const before = request({
      captures: [
        { ...newCapture({ name: "id", target: "res.body.id" }), secret: true },
        newCapture({
          name: "b",
          target: "res.status",
          scope: "environment",
          enabled: false,
        }),
      ],
    });
    const content = requestToContent("p", before, 1);
    const after = requestFromContent("p", content, "Add pet");
    expect(plain(after)).toEqual(plain(before));
    expect(after.captures?.map((c) => ({ ...c, id: "" }))).toEqual(
      before.captures?.map((c) => ({ ...c, id: "" })),
    );
    expect(content.doc.runtime).toMatchObject({
      actions: [
        {
          type: "set-variable",
          phase: "after-response",
          selector: { expression: "res.body.id", method: "jsonq" },
          variable: { name: "id", scope: "runtime" },
        },
        { disabled: true },
      ],
    });
  });

  it("imports the examples an OpenAPI document writes out", () => {
    const { collection } = fromOpenApi({
      openapi: "3.1.0",
      info: { title: "P", version: "1" },
      paths: {
        "/pets": {
          get: {
            responses: {
              "200": {
                description: "ok",
                content: {
                  "application/json": {
                    examples: {
                      two: { value: [1, 2] },
                      none: { value: [] },
                    },
                  },
                },
              },
              "404": {
                description: "no",
                content: { "text/plain": { example: "gone" } },
              },
              "500": {
                description: "schema only",
                content: { "application/json": { schema: { type: "object" } } },
              },
            },
          },
        },
      },
    });
    expect(
      first(collection).examples?.map((e) => [e.name, e.status, e.body]),
    ).toEqual([
      ["two", 200, "[\n  1,\n  2\n]"],
      ["none", 200, "[]"],
      ["404 Not Found", 404, "gone"],
    ]);
  });
});
