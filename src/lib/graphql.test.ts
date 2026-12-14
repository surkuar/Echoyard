import { describe, expect, it } from "vitest";
import { buildProxyRequest } from "./buildProxyRequest";
import { fromHar } from "./formats/har";
import { fromInsomnia } from "./formats/insomnia";
import { toOpenApi } from "./formats/openapi";
import { fromPostman, POSTMAN_SCHEMA, toPostman } from "./formats/postman";
import {
  chosenOperation,
  emptyGraphql,
  graphqlRequestBody,
  operationNames,
  parseGraphqlJson,
  variablesError,
} from "./graphql";
import type { CollectionRequest, GraphqlBody } from "./types";
import { newRequest } from "./utils";

const gql = (patch: Partial<GraphqlBody>) => ({ ...emptyGraphql(), ...patch });

const request = (graphql?: GraphqlBody) => {
  const draft = newRequest({ method: "POST", url: "https://x.test/graphql" });
  draft.body = { ...draft.body, mode: "graphql", graphql };
  return draft;
};

const TWO = `# query Commented { a }
query First($id: ID = "query Quoted {") { user(id: $id) { query } }
fragment query on User { name }
"""mutation InDoc"""
mutation Second { save }`;

describe("GraphQL (#56)", () => {
  it("finds operation names, ignoring comments, strings and fields", () => {
    expect(operationNames(TWO)).toEqual(["First", "Second"]);
    expect(operationNames("{ a }")).toEqual([]);
    expect(operationNames("query { a }")).toEqual([]);
  });

  it("chooses which operation to send", () => {
    const pick = (query: string, operationName = "") =>
      chosenOperation(gql({ query, operationName }));
    expect(pick(TWO)).toBe("First");
    expect(pick(TWO, "Second")).toBe("Second");
    expect(pick(TWO, "Renamed")).toBe("First");
    expect(pick("query Only { a }", "Old")).toBe("");
  });

  it("builds a JSON body, keeping large numbers as written", () => {
    const text = graphqlRequestBody(
      gql({
        query: "query($id: ID) {\n  a(id: $id)\n}",
        variables: '{\n  "id": 12345678901234567891,\n  "s": "a  b"\n}',
      }),
    );
    expect(text).toBe(
      '{"query":"query($id: ID) {\\n  a(id: $id)\\n}","variables":{"id":12345678901234567891,"s":"a  b"}}',
    );
    expect(graphqlRequestBody(emptyGraphql())).toBe('{"query":""}');
    expect(graphqlRequestBody(gql({ query: TWO }))).toContain(
      '"operationName":"First"',
    );
  });

  it("says why variables can't be sent", () => {
    expect(variablesError("  ")).toBeNull();
    expect(variablesError('{"a":1}')).toBeNull();
    expect(variablesError("null")).toBeNull();
    expect(variablesError("[1]")).toMatch("JSON object");
    expect(variablesError("{a}")).toMatch("aren't valid JSON");
  });

  it("is sent as JSON with {{variables}} filled in", () => {
    const draft = request(
      gql({ query: "{ {{field}} }", variables: '{"id": {{id}}}' }),
    );
    const sent = buildProxyRequest(draft, { field: "me", id: "7" });
    expect(sent.body).toEqual({
      type: "text",
      text: '{"query":"{ me }","variables":{"id":7}}',
    });
    expect(sent.headers).toEqual([["Content-Type", "application/json"]]);
    // A GET has no body; a mode with nothing typed yet is still valid.
    expect(buildProxyRequest({ ...draft, method: "GET" }).body).toBeUndefined();
    expect(buildProxyRequest(request()).body).toMatchObject({
      text: '{"query":""}',
    });
  });

  it("recognises GraphQL JSON, and leaves other JSON alone", () => {
    const read = (o: unknown) => parseGraphqlJson(JSON.stringify(o));
    expect(read({ query: "{ a }", variables: null })).toEqual(
      gql({ query: "{ a }" }),
    );
    expect(
      read({ query: "# c\nquery Q { a }", variables: '{"x":1}' }),
    ).toMatchObject({ variables: '{"x":1}' });
    expect(
      parseGraphqlJson(
        '{"variables":{"id":12345678901234567891,"q":"a,}"},"query":"{ a }","operationName":"Q"}',
      ),
    ).toEqual({
      query: "{ a }",
      variables: '{\n  "id": 12345678901234567891,\n  "q": "a,}"\n}',
      operationName: "Q",
    });
    for (const other of [
      { query: "shoes" },
      { query: "query about shoes" },
      { query: { match: {} } },
      { query: "{ a }", page: 1 },
      { query: "{ a }", variables: [1] },
      { query: "{ a }", operationName: 3 },
      [1],
      null,
    ])
      expect(read(other)).toBeNull();
    expect(parseGraphqlJson("nope")).toBeNull();
  });

  it("round-trips through Postman", () => {
    const body = gql({ query: "{ a }", variables: '{"x":1}' });
    const out = toPostman({
      id: "c",
      type: "folder",
      name: "C",
      children: [{ id: "r", type: "request", request: request(body) }],
    });
    expect(out.item[0]).toMatchObject({
      request: {
        body: {
          mode: "graphql",
          graphql: { query: "{ a }", variables: '{"x":1}' },
        },
      },
    });
    const back = fromPostman(out).collection.children[0] as CollectionRequest;
    expect(back.request.body).toMatchObject({ mode: "graphql", graphql: body });

    const asObject = fromPostman({
      info: { name: "c", schema: POSTMAN_SCHEMA },
      item: [
        {
          name: "r",
          request: {
            method: "POST",
            body: { mode: "graphql", graphql: { variables: { x: 1 } } },
          },
        },
      ],
    }).collection.children[0] as CollectionRequest;
    expect(asObject.request.body.graphql).toEqual(
      gql({ variables: '{\n  "x": 1\n}' }),
    );
  });

  const body = JSON.stringify({ query: "{ a }", variables: { x: 1 } });
  const imported = gql({ query: "{ a }", variables: '{\n  "x": 1\n}' });

  it("is imported from Insomnia", () => {
    const load = (text: string) =>
      fromInsomnia({
        _type: "export",
        __export_format: 4,
        resources: [
          {
            _id: "r",
            _type: "request",
            name: "Q",
            method: "POST",
            url: "https://x.test/graphql",
            body: { mimeType: "application/graphql", text },
          },
        ],
      });
    const good = load(body);
    const node = good.collections[0].children[0] as CollectionRequest;
    expect(node.request.body).toMatchObject({
      mode: "graphql",
      graphql: imported,
    });
    expect(good.warnings).toEqual([]);
    expect(load("{oops").warnings).toEqual([
      '"Q": the GraphQL body was imported as raw JSON.',
    ]);
  });

  it("is recognised in HAR files", () => {
    const { collection } = fromHar({
      log: {
        entries: [
          {
            request: {
              method: "POST",
              url: "https://x.test/graphql",
              headers: [],
              postData: { mimeType: "application/json", text: body },
            },
          },
        ],
      },
    });
    const folder = collection.children[0];
    const node = (
      folder.type === "folder" ? folder.children[0] : folder
    ) as CollectionRequest;
    expect(node.request.body).toMatchObject({
      mode: "graphql",
      graphql: imported,
    });
  });

  it("is exported to OpenAPI as a JSON example", () => {
    const example = (variables: string) => {
      const { doc } = toOpenApi({
        id: "c",
        type: "folder",
        name: "C",
        children: [
          {
            id: "r",
            type: "request",
            request: request(gql({ query: "{ a }", variables })),
          },
        ],
      });
      return JSON.stringify(doc);
    };
    expect(example('{"x":1}')).toContain(
      '"example":{"query":"{ a }","variables":{"x":1}}',
    );
    expect(example('{"x":{{x}}}')).toContain('"example":{"query":"{ a }"}');
  });
});
