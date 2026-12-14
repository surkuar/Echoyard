/**
 * A server's GraphQL schema (#56), read with an introspection query: what the
 * query editor suggests and what the docs panel shows. It pulls in the GraphQL
 * libraries, so load it with `import()`.
 */
import {
  buildClientSchema,
  getIntrospectionQuery,
  getNamedType,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
  isUnionType,
  type GraphQLArgument,
  type GraphQLSchema,
  type IntrospectionQuery,
} from "graphql";
import { getAutocompleteSuggestions, Position } from "graphql-language-service";

export const introspectionQuery = (): string => getIntrospectionQuery();

/** A field, argument or input field, with its type as GraphQL writes it. */
export interface SchemaMember {
  name: string;
  type: string;
  /** The type's name without [] and !, to open it. */
  typeName: string;
  args: SchemaMember[];
  description?: string;
  deprecated?: string;
}

export interface SchemaType {
  name: string;
  kind: "type" | "interface" | "input" | "enum" | "union" | "scalar";
  description?: string;
  fields: SchemaMember[];
  /** An enum's values, or a union's or interface's types. */
  values: string[];
}

export interface Suggestion {
  label: string;
  detail?: string;
  info?: string;
}

export interface SchemaHandle {
  /** The query, mutation and subscription types the server has. */
  roots: { operation: string; type: string }[];
  /** Every type's name, without GraphQL's own. */
  types: string[];
  describe: (name: string) => SchemaType | undefined;
  /** What can be written at `line`, `character` (both from 0). */
  suggest: (query: string, line: number, character: number) => Suggestion[];
}

interface Field {
  name: string;
  type: { toString: () => string };
  args?: readonly GraphQLArgument[];
  description?: string | null;
  deprecationReason?: string | null;
}

const member = (f: Field): SchemaMember => ({
  name: f.name,
  type: f.type.toString(),
  typeName: f.type.toString().replace(/[[\]!]/g, ""),
  args: (f.args ?? []).map(member),
  ...(f.description ? { description: f.description } : {}),
  ...(f.deprecationReason ? { deprecated: f.deprecationReason } : {}),
});

function describeType(
  schema: GraphQLSchema,
  name: string,
): SchemaType | undefined {
  const type = schema.getType(name);
  if (!type) return undefined;
  const base = {
    name,
    ...(type.description ? { description: type.description } : {}),
    fields: [] as SchemaMember[],
    values: [] as string[],
  };
  if (isObjectType(type) || isInterfaceType(type))
    return {
      ...base,
      kind: isObjectType(type) ? "type" : "interface",
      fields: Object.values(type.getFields()).map(member),
      values: isInterfaceType(type)
        ? schema.getPossibleTypes(type).map((t) => t.name)
        : [],
    };
  if (isInputObjectType(type))
    return {
      ...base,
      kind: "input",
      fields: Object.values(type.getFields()).map(member),
    };
  if (isEnumType(type))
    return {
      ...base,
      kind: "enum",
      values: type.getValues().map((v) => v.name),
    };
  if (isUnionType(type))
    return {
      ...base,
      kind: "union",
      values: type.getTypes().map((t) => t.name),
    };
  return { ...base, kind: "scalar" };
}

/**
 * {{variables}} outside strings aren't GraphQL, so stand a number of the same
 * length in for each, keeping every position where it was.
 */
const placeholders = (query: string) =>
  query.replace(/\{\{[^{}\n]*\}\}/g, (m) => "1".padEnd(m.length, " "));

function handle(schema: GraphQLSchema): SchemaHandle {
  const roots = (
    [
      ["query", schema.getQueryType()],
      ["mutation", schema.getMutationType()],
      ["subscription", schema.getSubscriptionType()],
    ] as const
  ).flatMap(([operation, type]) =>
    type ? [{ operation, type: type.name }] : [],
  );
  return {
    roots,
    types: Object.keys(schema.getTypeMap())
      .filter((n) => !n.startsWith("__"))
      .sort(),
    describe: (name) => describeType(schema, name),
    suggest: (query, line, character) =>
      getAutocompleteSuggestions(
        schema,
        placeholders(query),
        new Position(line, character),
      ).map((item) => {
        const info = item.documentation || item.type?.toString();
        return {
          label: item.label,
          ...(item.type ? { detail: getNamedType(item.type).name } : {}),
          ...(info ? { info } : {}),
        };
      }),
  };
}

/** Read the reply to the introspection query. Throws a readable message. */
export function readSchema(status: number, body: string): SchemaHandle {
  const failed = (why: string) =>
    new Error(`Couldn't read the schema (status ${status}): ${why}`);
  let reply: {
    data?: IntrospectionQuery;
    errors?: { message?: string }[];
  };
  try {
    reply = JSON.parse(body);
  } catch {
    throw failed("the reply isn't JSON. Is this a GraphQL endpoint?");
  }
  if (!reply?.data?.__schema)
    throw failed(
      reply?.errors?.[0]?.message ??
        "there is no schema in the reply. Introspection may be turned off.",
    );
  try {
    return handle(buildClientSchema(reply.data));
  } catch (err) {
    throw failed((err as Error).message);
  }
}
