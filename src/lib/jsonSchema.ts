/**
 * JSON Schema checks (#90), for assertions, scripts and the OpenAPI import.
 * The validator doesn't generate code, so it runs anywhere.
 */
import { Validator, type SchemaDraft } from "@cfworker/json-schema";
import { entries, isContainer, LosslessNumber, type Json } from "./jsonTree";

const MAX_ERRORS = 20;

/** The validator compares JS values, so big numbers lose their last digits. */
function plain(value: Json): unknown {
  if (value instanceof LosslessNumber) return Number(value.source);
  if (!isContainer(value)) return value;
  if (Array.isArray(value)) return value.map(plain);
  return Object.fromEntries(entries(value).map(([k, v]) => [k, plain(v)]));
}

function draftOf(schema: object): SchemaDraft {
  const declared = String((schema as { $schema?: unknown }).$schema ?? "");
  if (declared.includes("draft-04")) return "4";
  if (declared.includes("draft-07")) return "7";
  if (declared.includes("2019-09")) return "2019-09";
  return "2020-12";
}

/** "#/items/0" as "$.items[0]". */
function where(pointer: string): string {
  return pointer
    .split("/")
    .slice(1)
    .reduce((path, raw) => {
      const key = decodeURIComponent(raw)
        .replace(/~1/g, "/")
        .replace(/~0/g, "~");
      if (/^\d+$/.test(key)) return `${path}[${key}]`;
      return /^[\w$-]+$/.test(key)
        ? `${path}.${key}`
        : `${path}[${JSON.stringify(key)}]`;
    }, "$");
}

/** Keywords that only say something further down failed. */
const WRAPPERS = new Set([
  "properties",
  "patternProperties",
  "items",
  "prefixItems",
  "$ref",
  "allOf",
  "if",
  "false",
]);

/**
 * Why `value` doesn't match `schema`, one line each with its path; empty when
 * it does. Throws when the schema itself can't be used.
 */
export function schemaErrors(value: Json, schema: unknown): string[] {
  if (typeof schema !== "boolean" && (schema === null || !isObject(schema)))
    throw new Error("A JSON Schema is an object or a boolean.");
  const result = new Validator(
    // The validator marks up what it's given.
    typeof schema === "boolean" ? schema : structuredClone(schema),
    typeof schema === "boolean" ? "2020-12" : draftOf(schema),
    false,
  ).validate(plain(value));
  if (result.valid) return [];
  const useful = result.errors.filter(
    (e) =>
      !WRAPPERS.has(e.keyword) &&
      // Why each alternative failed would bury the point.
      !/\/(anyOf|oneOf)\/\d+\//.test(e.keywordLocation),
  );
  const lines = (useful.length ? useful : result.errors).map(
    (e) => `${where(e.instanceLocation)}: ${e.error}`,
  );
  return [...new Set(lines)].slice(0, MAX_ERRORS);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** Parse a schema written as text. */
export function parseSchema(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (err) {
    throw new Error(`The schema isn't JSON: ${(err as Error).message}`);
  }
}

// ---------- from OpenAPI ----------

/** Words that document or generate code, but check nothing. */
const ANNOTATIONS = new Set([
  "description",
  "title",
  "example",
  "examples",
  "externalDocs",
  "xml",
  "discriminator",
  "deprecated",
]);
const SCHEMA_MAPS = new Set([
  "properties",
  "patternProperties",
  "$defs",
  "definitions",
]);
const VERBATIM = new Set(["enum", "const", "default", "required"]);

/**
 * A schema out of an OpenAPI or Swagger document as one that stands alone:
 * what it refers to moves under $defs, and OpenAPI 3.0's own keywords become
 * JSON Schema. `lookup` follows a local $ref; returning undefined allows
 * anything in its place.
 */
export function standaloneSchema(
  schema: unknown,
  lookup: (ref: string) => unknown,
): unknown {
  const defs: Record<string, unknown> = {};
  const names = new Map<string, string>();

  const define = (ref: string): string | undefined => {
    const known = names.get(ref);
    if (known) return known;
    const target = lookup(ref);
    if (target === undefined) return undefined;
    const base =
      ref
        .split("/")
        .pop()!
        .replace(/[^\w.-]/g, "_") || "schema";
    let name = base;
    for (let n = 2; name in defs; n++) name = `${base}_${n}`;
    names.set(ref, name);
    // Named before it is converted, so a schema may refer to itself.
    defs[name] = true;
    defs[name] = convert(target);
    return name;
  };

  const convert = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(convert);
    if (!isObject(node)) return node;
    if (typeof node.$ref === "string") {
      const name = define(node.$ref);
      return name ? { $ref: `#/$defs/${name}` } : true;
    }
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) {
      if (ANNOTATIONS.has(key) || key.startsWith("x-")) continue;
      if (SCHEMA_MAPS.has(key) && isObject(value))
        out[key] = Object.fromEntries(
          Object.entries(value).map(([k, v]) => [k, convert(v)]),
        );
      else out[key] = VERBATIM.has(key) ? value : convert(value);
    }
    // Required to send, but never answered.
    if (Array.isArray(out.required) && isObject(node.properties)) {
      const properties = node.properties;
      out.required = out.required.filter((name) => {
        const p = properties[name as string];
        return !(isObject(p) && p.writeOnly === true);
      });
    }
    for (const side of ["Minimum", "Maximum"] as const) {
      const flag = `exclusive${side}`;
      const bound = side.toLowerCase();
      if (typeof out[flag] !== "boolean") continue;
      if (out[flag]) {
        out[flag] = out[bound];
        delete out[bound];
      } else delete out[flag];
    }
    if (out.nullable === true) {
      delete out.nullable;
      return { anyOf: [out, { type: "null" }] };
    }
    delete out.nullable;
    return out;
  };

  const root = convert(schema);
  return Object.keys(defs).length && isObject(root)
    ? { ...root, $defs: defs }
    : root;
}
