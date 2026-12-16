import { describe, expect, it } from "vitest";
import { newAssertion, runAssertions } from "./assertions";
import { prepareImport } from "./formats/detect";
import { schemaErrors, standaloneSchema } from "./jsonSchema";
import { runScript } from "./scripts/sandbox";
import { parseJson } from "./jsonTree";
import { findNode, flattenRequests } from "./tree";
import type { ProxyResponse } from "./types";

const schema = {
  type: "object",
  required: ["id", "name"],
  additionalProperties: false,
  properties: {
    id: { type: "integer" },
    name: { type: "string" },
    when: { type: "string", format: "date-time" },
    tags: { type: "array", items: { enum: ["a", "b"] } },
    note: { anyOf: [{ type: "string" }, { type: "null" }] },
  },
};

const response = (body: string): ProxyResponse => ({
  ok: true,
  status: 200,
  statusText: "OK",
  headers: [],
  cookies: [],
  body,
  bodyEncoding: "utf8",
  contentType: "application/json",
  sizeBytes: body.length,
  timeMs: 1,
  url: "http://x",
});

describe("schemaErrors", () => {
  it("passes a matching value, big numbers included", () => {
    expect(
      schemaErrors(
        parseJson('{"id":12345678901234567891,"name":"a","note":null}'),
        schema,
      ),
    ).toEqual([]);
  });

  it("gives each error with its path", () => {
    const errors = schemaErrors(
      { id: 1.5, when: "no", tags: ["a", "z"], note: 3, extra: 1 },
      schema,
    );
    expect(errors.map((e) => e.split(":")[0])).toEqual([
      "$",
      "$.id",
      "$.when",
      "$.tags[1]",
      "$.note",
      "$",
    ]);
    expect(errors[0]).toContain('required property "name"');
  });

  it("refuses a schema that isn't one", () => {
    expect(() => schemaErrors(1, "string")).toThrow("object or a boolean");
  });
});

describe("matchesSchema", () => {
  const run = (expected: string, body = '{"id":"x"}') =>
    runAssertions(
      [
        newAssertion({
          target: "res.body",
          operator: "matchesSchema",
          expected,
        }),
      ],
      response(body),
      { shape: '{"required":["id"]}' },
    )[0];

  it("checks the value, with the schema written out or in a variable", () => {
    expect(run("{{shape}}").passed).toBe(true);
    const failed = run('{"properties":{"id":{"type":"number"}}}');
    expect(failed.passed).toBe(false);
    expect(failed.message).toContain("$.id:");
    expect(failed.name).toBe("res.body matchesSchema");
  });

  it("says why a schema can't be used", () => {
    expect(run("{oops").message).toContain("isn't JSON");
  });
});

describe("standaloneSchema", () => {
  it("moves references under $defs, even recursive ones", () => {
    const docs: Record<string, unknown> = {
      "#/components/schemas/Node": {
        type: "object",
        description: "dropped",
        required: ["name", "password"],
        properties: {
          name: { type: "string", nullable: true },
          password: { type: "string", writeOnly: true },
          size: { type: "integer", minimum: 0, exclusiveMinimum: true },
          next: { $ref: "#/components/schemas/Node" },
        },
      },
    };
    const out = standaloneSchema(
      { $ref: "#/components/schemas/Node" },
      (ref) => docs[ref],
    );
    expect(schemaErrors({ name: null, next: { name: "b" } }, out)).toEqual([]);
    expect(schemaErrors({ name: "a", size: 0 }, out)).not.toEqual([]);
    expect(schemaErrors({ name: "a", next: { name: 1 } }, out)).not.toEqual([]);
    expect(JSON.stringify(out)).not.toContain("dropped");
  });
});

describe("OpenAPI import", () => {
  const spec = JSON.stringify({
    openapi: "3.0.3",
    info: { title: "Pets", version: "1" },
    paths: {
      "/pets": {
        get: {
          responses: {
            "200": {
              description: "ok",
              content: {
                "application/json": {
                  schema: {
                    type: "array",
                    items: { $ref: "#/components/schemas/Pet" },
                  },
                },
              },
            },
          },
        },
        delete: { responses: { "204": { description: "gone" } } },
      },
    },
    components: {
      schemas: { Pet: { type: "object", required: ["name"] } },
    },
  });
  const requests = (schemaAssertions: boolean) => {
    const plan = prepareImport(spec, "pets.json", { schemaAssertions });
    if (plan.format !== "openapi") throw new Error(plan.format);
    expect(findNode([plan.collection], plan.collection.id)).toBeTruthy();
    return flattenRequests([plan.collection]).map((r) => r.node.request);
  };

  it("adds an assertion from the success response only when asked", () => {
    expect(requests(false).every((r) => !r.assertions)).toBe(true);
    const [get, remove] = requests(true);
    expect(remove.assertions).toBeUndefined();
    const test = (body: string) =>
      runAssertions(get.assertions, response(body))[0].passed;
    expect(test('[{"name":"Rex"}]')).toBe(true);
    expect(test("[{}]")).toBe(false);
  });
});

describe("assert.schema in a script", () => {
  it("fails the test with the errors", async () => {
    const out = await runScript(
      `test("shape", () => assert.schema(res.json(), { required: ["id"] }));
       test("text schema", () => assert.schema(1, '{"type":"number"}'));`,
      {
        request: { method: "GET", url: "http://x", headers: [] },
        response: {
          status: 200,
          statusText: "OK",
          headers: {},
          body: "{}",
          responseTime: 1,
        },
        env: null,
        vars: {},
      },
    );
    expect(out.tests.map((t) => t.passed)).toEqual([false, true]);
    expect(out.tests[0].message).toContain('required property "id"');
  });
});
