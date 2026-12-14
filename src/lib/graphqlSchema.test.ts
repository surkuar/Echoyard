import { buildSchema, graphql } from "graphql";
import { beforeAll, describe, expect, it } from "vitest";
import {
  introspectionQuery,
  readSchema,
  type SchemaHandle,
} from "./graphqlSchema";

const server = buildSchema(`
  "A person."
  type User implements Named {
    name: String!
    "Where to write."
    email: String
    nick: String @deprecated(reason: "Use name.")
    friends(first: Int): [User!]!
  }
  interface Named { name: String! }
  union Result = User
  enum Role { ADMIN GUEST }
  input Filter { role: Role }
  type Query { user(id: ID!): User, search(filter: Filter): [Result] }
  type Mutation { rename(name: String!): User }
`);

const introspect = async () =>
  JSON.stringify(
    await graphql({ schema: server, source: introspectionQuery() }),
  );

let schema: SchemaHandle;
beforeAll(async () => {
  schema = readSchema(200, await introspect());
});

/** Suggestions where `|` stands in `query`. */
function at(query: string) {
  const before = query.slice(0, query.indexOf("|")).split("\n");
  return schema
    .suggest(
      query.replace("|", ""),
      before.length - 1,
      before[before.length - 1].length,
    )
    .map((s) => s.label);
}

describe("GraphQL schema (#56)", () => {
  it("lists the roots and types", () => {
    expect(schema.roots).toEqual([
      { operation: "query", type: "Query" },
      { operation: "mutation", type: "Mutation" },
    ]);
    expect(schema.types).toContain("User");
    expect(schema.types.some((t) => t.startsWith("__"))).toBe(false);
  });

  it("describes each kind of type", () => {
    const user = schema.describe("User")!;
    expect(user).toMatchObject({ kind: "type", description: "A person." });
    expect(user.fields).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: "nick",
          deprecated: "Use name.",
        }),
        expect.objectContaining({
          name: "friends",
          type: "[User!]!",
          typeName: "User",
          args: [expect.objectContaining({ name: "first", type: "Int" })],
        }),
      ]),
    );
    expect(schema.describe("Named")).toMatchObject({
      kind: "interface",
      values: ["User"],
    });
    expect(schema.describe("Result")).toMatchObject({
      kind: "union",
      values: ["User"],
    });
    expect(schema.describe("Role")).toMatchObject({
      kind: "enum",
      values: ["ADMIN", "GUEST"],
    });
    expect(schema.describe("Filter")).toMatchObject({ kind: "input" });
    expect(schema.describe("String")).toMatchObject({ kind: "scalar" });
    expect(schema.describe("Nope")).toBeUndefined();
  });

  it("suggests fields and arguments where the cursor is", () => {
    expect(at("{ |}")).toEqual(expect.arrayContaining(["user", "search"]));
    expect(at("query {\n  user(id: 1) {\n    na|\n  }\n}")).toContain("name");
    expect(at("{ user(|) { name } }")).toContain("id");
    expect(at("mutation { |}")).toContain("rename");
    // {{variables}} outside strings don't stop suggestions.
    expect(at("{ user(id: {{id}}) { friends(first: {{n}}) { |} } }")).toContain(
      "email",
    );
  });

  it("says why a reply has no schema", () => {
    expect(() => readSchema(404, "<html>")).toThrow(/status 404.*isn't JSON/);
    expect(() =>
      readSchema(400, '{"errors":[{"message":"Introspection is disabled"}]}'),
    ).toThrow("Introspection is disabled");
    expect(() => readSchema(200, "{}")).toThrow("may be turned off");
    expect(() => readSchema(200, '{"data":{"__schema":{}}}')).toThrow(
      "Couldn't read the schema",
    );
  });
});
