import { newAssertion } from "../assertions";
import { standaloneSchema } from "../jsonSchema";
import { MAX_EXAMPLE_BODY } from "../examples";
import { emptyGraphql, graphqlRequestBody, variablesError } from "../graphql";
import { withEffectiveAuth } from "../auth";
import type {
  AuthConfig,
  BodyConfig,
  CollectionFolder,
  CollectionNode,
  HttpMethod,
  KeyValue,
  RawLanguage,
  RequestDraft,
  Assertion,
  ResponseExample,
  SpecOperation,
} from "../types";
import { splitUrl, urlWithParams } from "../url";
import { hashText, newRequest, uid } from "../utils";

/**
 * Import OpenAPI 3.0/3.1 and Swagger 2.0 documents as a collection, and export
 * a collection as a basic OpenAPI 3.0 document.
 *
 * Only local references (#/...) are followed; remote ones are never fetched.
 */

type Obj = Record<string, unknown>;

const isObj = (v: unknown): v is Obj =>
  !!v && typeof v === "object" && !Array.isArray(v);

const str = (v: unknown): string =>
  v === undefined || v === null
    ? ""
    : typeof v === "string"
      ? v
      : typeof v === "object"
        ? JSON.stringify(v)
        : String(v);

/** A version field; unquoted YAML like `swagger: 2.0` reads as a number. */
const isVersion = (v: unknown) =>
  typeof v === "string" || typeof v === "number";

/** True for objects that look like an OpenAPI or Swagger document. */
export function isOpenApi(doc: unknown): boolean {
  return isObj(doc) && (isVersion(doc.openapi) || isVersion(doc.swagger));
}

export interface OpenApiImport {
  collection: CollectionFolder;
  /** baseUrl, path parameters and auth placeholders, as an environment. */
  environment: { name: string; variables: KeyValue[] };
  /** "OpenAPI 3.1", "Swagger 2.0", ... */
  version: string;
  warnings: string[];
  /**
   * The whole JSON body of each request, by request id: its example, plus the
   * schema's fields the example leaves out. For Sync with spec (#144).
   */
  bodies: Map<string, unknown>;
}

export interface OpenApiOptions {
  /** Check each response against the schema the document gives it. */
  schemaAssertions?: boolean;
}

const METHODS = [
  "get",
  "put",
  "post",
  "delete",
  "options",
  "head",
  "patch",
] as const;

// ---------- references ----------

class Resolver {
  private remoteWarned = false;
  constructor(
    private doc: Obj,
    private warn: (m: string) => void,
  ) {}

  /** Look up a local JSON pointer such as #/components/schemas/Pet. */
  private lookup(ref: string): unknown {
    if (!ref.startsWith("#")) {
      if (!this.remoteWarned)
        this.warn(
          `References to other files (like "${ref}") aren't followed, so those parts were left empty.`,
        );
      this.remoteWarned = true;
      return undefined;
    }
    let node: unknown = this.doc;
    for (const raw of ref.slice(1).split("/").filter(Boolean)) {
      const key = decodeURIComponent(raw)
        .replace(/~1/g, "/")
        .replace(/~0/g, "~");
      if (!isObj(node) && !Array.isArray(node)) return undefined;
      node = (node as Obj)[key];
    }
    if (node === undefined) this.warn(`Reference "${ref}" wasn't found.`);
    return node;
  }

  /**
   * Follow $ref chains on one object. Returns undefined for a reference that
   * can't be followed or that loops back to one already being followed.
   */
  deref<T = Obj>(value: unknown, seen: Set<string> = new Set()): T | undefined {
    let v = value;
    const chain = new Set(seen);
    while (isObj(v) && typeof v.$ref === "string") {
      const ref = v.$ref;
      if (chain.has(ref)) {
        // Loops through refs already being followed (a recursive schema)
        // are expected; a ref that only leads back to itself isn't.
        if (!seen.has(ref))
          this.warn(
            `Reference "${ref}" leads back to itself, so it was left out.`,
          );
        return undefined;
      }
      chain.add(ref);
      v = this.lookup(ref);
    }
    return v as T | undefined;
  }

  /** The refs followed to reach `value`, added to `seen`. */
  refsOf(value: unknown, seen: Set<string>): Set<string> {
    const out = new Set(seen);
    let v = value;
    while (isObj(v) && typeof v.$ref === "string" && !out.has(v.$ref)) {
      out.add(v.$ref);
      v = this.lookup(v.$ref);
    }
    return out;
  }
}

// ---------- saved examples (#88) ----------

const STATUS_TEXT: Record<number, string> = {
  200: "OK",
  201: "Created",
  202: "Accepted",
  204: "No Content",
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  409: "Conflict",
  422: "Unprocessable Content",
  429: "Too Many Requests",
  500: "Internal Server Error",
};

/** The examples the document writes out; none are made up from schemas. */
function responseExamples(
  op: Obj,
  r: Resolver,
  swagger: boolean,
): ResponseExample[] {
  if (!isObj(op.responses)) return [];
  const out: ResponseExample[] = [];
  for (const [code, raw] of Object.entries(op.responses)) {
    const status = Number(code);
    const response = r.deref<Obj>(raw);
    if (!status || !isObj(response)) continue;
    const statusText = STATUS_TEXT[status] ?? "";
    const add = (type: string, value: unknown, name?: string) => {
      if (value === undefined) return;
      const body =
        typeof value === "string" ? value : JSON.stringify(value, null, 2);
      if (body.length > MAX_EXAMPLE_BODY) return;
      out.push({
        id: uid(),
        name: name ?? `${status} ${statusText}`.trim(),
        status,
        statusText,
        headers: [["Content-Type", type]],
        body,
      });
    };
    if (swagger) {
      // Swagger 2.0: a value per content type.
      if (isObj(response.examples))
        for (const [type, value] of Object.entries(response.examples))
          add(type, value);
      continue;
    }
    if (!isObj(response.content)) continue;
    for (const [type, rawMedia] of Object.entries(response.content)) {
      const media = r.deref<Obj>(rawMedia);
      if (!isObj(media)) continue;
      if (media.example !== undefined) add(type, media.example);
      else if (isObj(media.examples))
        for (const [name, item] of Object.entries(media.examples)) {
          const example = r.deref<Obj>(item);
          if (isObj(example)) add(type, example.value, name);
        }
    }
  }
  return out;
}

// ---------- schema assertions (#90) ----------

/** Longer ones would make a request unwieldy to edit and save. */
const MAX_SCHEMA_CHARS = 100_000;

/** A check of the response body against the operation's success schema. */
function schemaAssertion(
  op: Obj,
  r: Resolver,
  swagger: boolean,
): Assertion | undefined {
  if (!isObj(op.responses)) return undefined;
  const status = Object.keys(op.responses)
    .sort()
    .find((s) => /^2(\d\d|XX)$/i.test(s));
  const response = status ? r.deref<Obj>(op.responses[status]) : undefined;
  if (!isObj(response)) return undefined;
  let schema: unknown = response.schema;
  if (!swagger) {
    const content = isObj(response.content) ? response.content : {};
    const type = Object.keys(content).find((t) => /[/+]json\b/i.test(t));
    const media = type ? r.deref<Obj>(content[type]) : undefined;
    schema = isObj(media) ? media.schema : undefined;
  }
  if (!isObj(schema)) return undefined;
  const text = JSON.stringify(
    standaloneSchema(schema, (ref) => r.deref({ $ref: ref })),
  );
  if (text.length > MAX_SCHEMA_CHARS) return undefined;
  return newAssertion({
    target: "res.body",
    operator: "matchesSchema",
    expected: text,
  });
}

// ---------- example values from schemas ----------

const MAX_DEPTH = 8;

function exampleFor(
  schema: unknown,
  r: Resolver,
  seen: Set<string> = new Set(),
  depth = 0,
  /** Every field of the schema, even if an object's own example has fewer. */
  full = false,
): unknown {
  if (depth > MAX_DEPTH) return undefined;
  const refs = r.refsOf(schema, seen);
  const s = r.deref(schema, seen);
  if (!isObj(s)) return undefined;
  const composite =
    isObj(s.properties) ||
    isObj(s.items) ||
    [s.allOf, s.oneOf, s.anyOf].some(Array.isArray);
  if (!full || !composite) {
    if (s.example !== undefined) return s.example;
    if (Array.isArray(s.examples) && s.examples.length) return s.examples[0];
    if (s.default !== undefined) return s.default;
  }
  if (s.const !== undefined) return s.const;
  if (Array.isArray(s.enum) && s.enum.length) return s.enum[0];
  const next = (x: unknown) => exampleFor(x, r, refs, depth + 1, full);

  if (Array.isArray(s.allOf)) {
    const merged: Obj = {};
    let other: unknown;
    for (const part of s.allOf) {
      const v = next(part);
      if (isObj(v)) Object.assign(merged, v);
      else if (v !== undefined) other = v;
    }
    return Object.keys(merged).length ? merged : other;
  }
  for (const key of ["oneOf", "anyOf"] as const) {
    const list = s[key];
    if (Array.isArray(list) && list.length) return next(list[0]);
  }

  // 3.1 allows type: ["string", "null"].
  const type = Array.isArray(s.type)
    ? s.type.find((t) => t !== "null")
    : s.type;
  if (type === "object" || (!type && isObj(s.properties))) {
    const out: Obj = {};
    if (isObj(s.properties)) {
      for (const [k, v] of Object.entries(s.properties)) {
        const prop = r.deref<Obj>(v, refs);
        if (prop?.readOnly) continue;
        const ex = next(v);
        if (ex !== undefined) out[k] = ex;
      }
    }
    return out;
  }
  if (type === "array") {
    const item = next(s.items);
    return item === undefined ? [] : [item];
  }
  if (type === "integer" || type === "number") return 0;
  if (type === "boolean") return true;
  if (type === "null") return null;
  if (type === "string") {
    return (
      {
        "date-time": "2024-01-01T00:00:00Z",
        date: "2024-01-01",
        email: "user@example.com",
        uuid: "00000000-0000-0000-0000-000000000000",
        uri: "https://example.com",
        url: "https://example.com",
        hostname: "example.com",
        ipv4: "127.0.0.1",
        byte: "",
        binary: "",
      }[str(s.format)] ?? "string"
    );
  }
  return undefined;
}

/** `over` on top of `base`; a list becomes one item with every item's fields. */
function overlay(base: unknown, over: unknown): unknown {
  if (over === undefined) return base;
  if (Array.isArray(base) || Array.isArray(over)) {
    if (!Array.isArray(over)) return over;
    const item = over.reduce(
      overlay,
      Array.isArray(base) ? base[0] : undefined,
    );
    return item === undefined ? [] : [item];
  }
  if (!isObj(base) || !isObj(over)) return over;
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = overlay(out[k], v);
  return out;
}

const escapeStep = (key: string) =>
  key.replace(/~/g, "~0").replace(/\//g, "~1");

/** A field's path inside a JSON body; "[]" stands for the items of a list. */
export const fieldPath = (parent: string, key: string) =>
  `${parent}/${escapeStep(key)}`;
export const itemPath = (parent: string) => `${parent}/[]`;

/** The path of every field in a JSON value. */
function fieldPaths(value: unknown, parent = ""): string[] {
  if (Array.isArray(value))
    return value.length ? fieldPaths(value[0], itemPath(parent)) : [];
  if (!isObj(value)) return [];
  return Object.entries(value).flatMap(([key, v]) => {
    const path = fieldPath(parent, key);
    return [path, ...fieldPaths(v, path)];
  });
}

// ---------- servers ----------

function serverUrl(doc: Obj, warn: (m: string) => void): string {
  if (isVersion(doc.swagger)) {
    const host = str(doc.host);
    const base = str(doc.basePath);
    const schemes = Array.isArray(doc.schemes) ? doc.schemes.map(str) : [];
    const scheme = schemes.includes("https")
      ? "https"
      : (schemes[0] ?? "https");
    if (!host) {
      warn('The API has no "host", so set baseUrl in the new environment.');
      return base.replace(/\/+$/, "");
    }
    return `${scheme}://${host}${base}`.replace(/\/+$/, "");
  }
  const servers = Array.isArray(doc.servers) ? doc.servers.filter(isObj) : [];
  if (!servers.length) {
    warn("The API lists no servers, so set baseUrl in the new environment.");
    return "";
  }
  const server = servers[0];
  const vars = isObj(server.variables) ? server.variables : {};
  const url = str(server.url)
    .replace(/\{([^}]+)\}/g, (m, name: string) => {
      const v = vars[name];
      return isObj(v) && v.default !== undefined ? str(v.default) : m;
    })
    .replace(/\/+$/, "");
  if (servers.length > 1)
    warn(
      `The API lists ${servers.length} servers; baseUrl was set to the first, ${url}.`,
    );
  if (!/^[a-z][\w+.-]*:\/\//i.test(url))
    warn(
      `The server URL "${url}" is relative, so set baseUrl to the full address in the new environment.`,
    );
  return url.replace(/\/+$/, "");
}

// ---------- auth ----------

interface AuthResult {
  auth: AuthConfig;
  variables: string[];
}

function importAuth(
  doc: Obj,
  op: Obj,
  r: Resolver,
  warn: (m: string) => void,
): AuthResult {
  const none: AuthResult = { auth: { type: "none" }, variables: [] };
  const security = Array.isArray(op.security)
    ? op.security
    : Array.isArray(doc.security)
      ? doc.security
      : [];
  // Each entry is an alternative; an empty one ({}) means auth is optional.
  const first = security.find((s) => isObj(s) && Object.keys(s).length);
  if (!isObj(first)) return none;
  const name = Object.keys(first)[0];
  const schemes = isObj(doc.components)
    ? (doc.components as Obj).securitySchemes
    : doc.securityDefinitions;
  const scheme = isObj(schemes) ? r.deref<Obj>(schemes[name]) : undefined;
  if (!isObj(scheme)) {
    warn(`Security scheme "${name}" isn't defined, so it was left out.`);
    return none;
  }
  const type = str(scheme.type);
  const httpScheme = str(scheme.scheme).toLowerCase();
  if ((type === "http" && httpScheme === "basic") || type === "basic")
    return {
      auth: {
        type: "basic",
        username: "{{username}}",
        password: "{{password}}",
      },
      variables: ["username", "password"],
    };
  if (type === "http" && httpScheme === "digest")
    return {
      auth: {
        type: "digest",
        username: "{{username}}",
        password: "{{password}}",
      },
      variables: ["username", "password"],
    };
  if (type === "http" && httpScheme === "bearer")
    return {
      auth: { type: "bearer", token: "{{bearerToken}}" },
      variables: ["bearerToken"],
    };
  if (type === "apiKey") {
    const where = str(scheme.in);
    if (where === "header" || where === "query")
      return {
        auth: {
          type: "apikey",
          key: str(scheme.name),
          value: "{{apiKey}}",
          addTo: where,
        },
        variables: ["apiKey"],
      };
    warn(
      `API key "${name}" is sent in a cookie, which isn't supported, so it was left out.`,
    );
    return none;
  }
  if (type === "oauth2" || type === "openIdConnect") {
    warn(
      `"${name}" uses ${type === "oauth2" ? "OAuth 2.0" : "OpenID Connect"}, so it was set up as a bearer token ({{accessToken}}). Get a token and put it in the environment.`,
    );
    return {
      auth: { type: "bearer", token: "{{accessToken}}" },
      variables: ["accessToken"],
    };
  }
  warn(`Security scheme "${name}" (${type || "unknown"}) isn't supported.`);
  return none;
}

// ---------- bodies ----------

/** A form-data file field with no file chosen yet. */
const fileRow = (key: string, enabled: boolean): KeyValue => ({
  id: uid(),
  key,
  value: "",
  enabled,
  type: "file",
});

const emptyBody = (): BodyConfig => ({
  mode: "none",
  raw: "",
  rawLanguage: "json",
  formData: [],
  urlencoded: [],
});

const row = (
  key: string,
  value: string,
  enabled = true,
  description?: string,
): KeyValue => ({
  id: uid(),
  key,
  value,
  enabled,
  ...(description ? { description } : {}),
});

/** The media type to use, preferring JSON, then forms, then the rest. */
function pickMedia(types: string[]): string | undefined {
  const order = [
    (t: string) => t === "application/json",
    (t: string) => /[/+]json\b/.test(t),
    (t: string) => t === "application/x-www-form-urlencoded",
    (t: string) => t === "multipart/form-data",
    (t: string) => /xml/.test(t),
    (t: string) => t.startsWith("text/"),
    () => true,
  ];
  for (const test of order) {
    const found = types.find(test);
    if (found) return found;
  }
  return undefined;
}

function formRows(
  value: unknown,
  schema: unknown,
  r: Resolver,
  name: string,
  warn: (m: string) => void,
): KeyValue[] {
  const s = r.deref<Obj>(schema);
  const props = isObj(s) && isObj(s.properties) ? s.properties : {};
  const required = new Set(
    isObj(s) && Array.isArray(s.required) ? s.required.map(str) : [],
  );
  const values = isObj(value) ? value : {};
  const out: KeyValue[] = [];
  const keys = new Set([...Object.keys(props), ...Object.keys(values)]);
  for (const key of keys) {
    const p = r.deref<Obj>(props[key]);
    if (isObj(p) && (p.format === "binary" || p.type === "file")) {
      out.push(fileRow(key, required.size === 0 || required.has(key)));
      warn(`"${name}": choose a file for field "${key}" before sending.`);
      continue;
    }
    out.push(
      row(
        key,
        str(values[key] ?? exampleFor(props[key], r)),
        required.size === 0 || required.has(key),
        isObj(p) ? str(p.description) : undefined,
      ),
    );
  }
  return out;
}

interface SpecBody {
  body: BodyConfig;
  /** Its media type; none for a request without a body. */
  type?: string;
  /** See OpenApiImport.bodies. */
  json?: unknown;
}

function bodyFromMedia(
  mediaType: string,
  media: Obj,
  r: Resolver,
  name: string,
  warn: (m: string) => void,
): SpecBody {
  const body = emptyBody();
  let example: unknown = media.example;
  if (example === undefined && isObj(media.examples)) {
    const first = r.deref<Obj>(Object.values(media.examples)[0]);
    if (isObj(first)) example = first.value;
  }
  if (example === undefined) example = exampleFor(media.schema, r);

  if (mediaType === "application/x-www-form-urlencoded") {
    body.mode = "urlencoded";
    body.urlencoded = formRows(example, media.schema, r, name, warn);
    return { body, type: mediaType };
  }
  if (mediaType === "multipart/form-data") {
    body.mode = "form-data";
    body.formData = formRows(example, media.schema, r, name, warn);
    return { body, type: mediaType };
  }
  const language: RawLanguage = /json/.test(mediaType)
    ? "json"
    : /xml/.test(mediaType)
      ? "xml"
      : "text";
  body.mode = "raw";
  body.rawLanguage = language;
  if (language === "json")
    body.raw =
      example === undefined
        ? ""
        : typeof example === "string"
          ? example
          : JSON.stringify(example, null, 2);
  else if (typeof example === "string") body.raw = example;
  else if (example !== undefined && language === "xml")
    warn(`"${name}": an XML example body couldn't be made from the schema.`);
  else if (example !== undefined) body.raw = str(example);
  if (language !== "json") return { body, type: mediaType };
  const all = exampleFor(media.schema, r, new Set(), 0, true);
  return { body, type: mediaType, json: overlay(all, example) };
}

// ---------- operations ----------

interface Param {
  name: string;
  in: string;
  required?: boolean;
  description?: string;
  schema?: unknown;
  example?: unknown;
  examples?: unknown;
  default?: unknown;
  type?: string;
  enum?: unknown[];
}

/** A parameter value: arrays as comma-separated values. */
const paramValue = (v: unknown) =>
  Array.isArray(v) ? v.map(str).join(",") : str(v);

function paramExample(p: Param, r: Resolver): string {
  const str = paramValue;
  if (p.example !== undefined) return str(p.example);
  if (isObj(p.examples)) {
    const first = r.deref<Obj>(Object.values(p.examples)[0]);
    if (isObj(first) && first.value !== undefined) return str(first.value);
  }
  if (p.default !== undefined) return str(p.default);
  if (Array.isArray(p.enum) && p.enum.length) return str(p.enum[0]);
  // Swagger 2.0 keeps the type on the parameter itself.
  const v = exampleFor(p.schema ?? (p.type ? p : undefined), r);
  return v === undefined || v === "string" ? "" : str(v);
}

/** The kind of auth, without its values, to tell whether a spec changed it. */
export const authKind = (auth: AuthConfig): string =>
  auth.type === "apikey" ? `apikey:${auth.addTo}:${auth.key}` : auth.type;

interface Built {
  request: RequestDraft;
  json?: unknown;
  tag?: string;
  pathVars: Map<string, string>;
  authVars: string[];
}

function buildOperation(
  doc: Obj,
  path: string,
  method: (typeof METHODS)[number],
  pathItem: Obj,
  op: Obj,
  r: Resolver,
  warn: (m: string) => void,
  swagger: boolean,
  options: OpenApiOptions,
): Built {
  const METHOD = method.toUpperCase() as HttpMethod;
  const name =
    str(op.summary).trim() || str(op.operationId).trim() || `${METHOD} ${path}`;

  // Path-level parameters, overridden by operation ones with the same name/in.
  const params = new Map<string, Param>();
  for (const list of [pathItem.parameters, op.parameters]) {
    if (!Array.isArray(list)) continue;
    for (const raw of list) {
      const p = r.deref<Param>(raw);
      if (!isObj(p) || !p.name || !p.in) continue;
      params.set(`${p.in}:${p.name}`, p);
    }
  }

  const query: KeyValue[] = [];
  const headers: KeyValue[] = [];
  const pathVars = new Map<string, string>();
  let content: SpecBody = { body: emptyBody() };
  const formParams: Param[] = [];
  let bodyParam: Param | undefined;
  for (const p of params.values()) {
    const value = paramExample(p, r);
    if (p.in === "path") pathVars.set(p.name, value);
    else if (p.in === "query")
      query.push(row(p.name, value, !!p.required, p.description));
    else if (p.in === "header") {
      // These are set by Echoyard itself (or by the auth settings).
      if (/^(accept|content-type|authorization)$/i.test(p.name)) continue;
      headers.push(row(p.name, value, !!p.required, p.description));
    } else if (p.in === "cookie")
      warn(`"${name}": cookie parameter "${p.name}" was left out.`);
    else if (p.in === "body") bodyParam = p;
    else if (p.in === "formData") formParams.push(p);
  }

  if (swagger) {
    const consumes = (
      Array.isArray(op.consumes)
        ? op.consumes
        : Array.isArray(doc.consumes)
          ? doc.consumes
          : []
    ).map(str);
    if (bodyParam) {
      const type = pickMedia(consumes) ?? "application/json";
      content = bodyFromMedia(
        /form/.test(type) ? "application/json" : type,
        { schema: bodyParam.schema },
        r,
        name,
        warn,
      );
    } else if (formParams.length) {
      const multipart =
        consumes.includes("multipart/form-data") ||
        formParams.some((p) => p.type === "file");
      const rows: KeyValue[] = [];
      for (const p of formParams) {
        if (p.type === "file") {
          rows.push(fileRow(p.name, !!p.required));
          warn(
            `"${name}": choose a file for field "${p.name}" before sending.`,
          );
          continue;
        }
        rows.push(row(p.name, paramExample(p, r), !!p.required, p.description));
      }
      const body = emptyBody();
      body.mode = multipart ? "form-data" : "urlencoded";
      if (multipart) body.formData = rows;
      else body.urlencoded = rows;
      content = {
        body,
        type: multipart
          ? "multipart/form-data"
          : "application/x-www-form-urlencoded",
      };
    }
  } else {
    const rb = r.deref<Obj>(op.requestBody);
    if (isObj(rb) && isObj(rb.content)) {
      const type = pickMedia(Object.keys(rb.content));
      const media = type ? r.deref<Obj>(rb.content[type]) : undefined;
      if (type && isObj(media)) {
        content = bodyFromMedia(type, media, r, name, warn);
        const standard = [
          "application/json",
          "application/xml",
          "text/plain",
          "application/x-www-form-urlencoded",
          "multipart/form-data",
        ];
        if (!standard.includes(type))
          headers.unshift(row("Content-Type", type));
      }
    }
  }

  const urlPath = path.replace(/\{([^}]+)\}/g, "{{$1}}");
  const url = urlWithParams(`{{baseUrl}}${urlPath}`, query);
  const { auth, variables } = importAuth(doc, op, r, warn);
  const tags = Array.isArray(op.tags) ? op.tags.map(str).filter(Boolean) : [];
  const examples = responseExamples(op, r, swagger);
  const assertion = options.schemaAssertions
    ? schemaAssertion(op, r, swagger)
    : undefined;
  const { body, type, json } = content;
  const operationId = str(op.operationId).trim();
  const keys = (rows: KeyValue[]) => rows.map((h) => h.key);
  const spec: SpecOperation = {
    method: METHOD,
    path,
    ...(operationId ? { operationId } : {}),
    query: keys(query),
    // Content-Type follows the body's type.
    headers: keys(headers).filter((k) => !/^content-type$/i.test(k)),
    auth: authKind(auth),
    ...(type
      ? {
          body: {
            type,
            fields:
              body.mode === "raw"
                ? fieldPaths(json)
                : keys([...body.formData, ...body.urlencoded]),
          },
        }
      : {}),
    ...(assertion ? { schema: hashText(assertion.expected) } : {}),
  };
  return {
    json,
    request: newRequest({
      spec,
      name,
      method: METHOD,
      url,
      params: query,
      headers,
      auth,
      body,
      ...docsFrom(op.description),
      ...(assertion ? { assertions: [assertion] } : {}),
      ...(examples.length ? { examples } : {}),
    }),
    tag: tags[0],
    pathVars,
    authVars: variables,
  };
}

/** Parse an OpenAPI 3.x or Swagger 2.0 document. Throws if it isn't one. */
export function fromOpenApi(
  json: unknown,
  options: OpenApiOptions = {},
): OpenApiImport {
  if (!isOpenApi(json))
    throw new Error(
      'This isn\'t an OpenAPI document (expected "openapi" or "swagger").',
    );
  const doc = json as Obj;
  const swagger = isVersion(doc.swagger);
  const rawVersion = swagger ? doc.swagger : doc.openapi;
  const versionNumber =
    typeof rawVersion === "number" && Number.isInteger(rawVersion)
      ? `${rawVersion}.0`
      : str(rawVersion);
  if (
    swagger
      ? !versionNumber.startsWith("2.")
      : !/^3\.[01]\b/.test(versionNumber)
  )
    throw new Error(
      `${swagger ? "Swagger" : "OpenAPI"} ${versionNumber} isn't supported. Echoyard reads OpenAPI 3.0, 3.1 and Swagger 2.0.`,
    );
  const version = `${swagger ? "Swagger" : "OpenAPI"} ${versionNumber}`;
  const warnings: string[] = [];
  const warn = (m: string) => {
    if (!warnings.includes(m)) warnings.push(m);
  };
  const r = new Resolver(doc, warn);
  const info = isObj(doc.info) ? doc.info : {};
  const title = str(info.title).trim() || "Imported API";

  const baseUrl = serverUrl(doc, warn);
  const root: CollectionNode[] = [];
  const folders = new Map<string, CollectionFolder>();
  // Folders follow the order of the top-level tags list, then first use.
  if (Array.isArray(doc.tags))
    for (const t of doc.tags)
      if (isObj(t) && t.name)
        folders.set(str(t.name), {
          ...newFolder(str(t.name)),
          ...docsFrom(t.description),
        });
  const pathVars = new Map<string, string>();
  const authVars = new Set<string>();
  const bodies = new Map<string, unknown>();

  const paths = isObj(doc.paths) ? doc.paths : {};
  if (!Object.keys(paths).length && !isObj(doc.webhooks))
    warn("The API has no paths, so the collection is empty.");
  if (isObj(doc.webhooks) && Object.keys(doc.webhooks).length)
    warn("Webhooks were left out; only paths are imported.");

  for (const [path, rawItem] of Object.entries(paths)) {
    const pathItem = r.deref<Obj>(rawItem);
    if (!isObj(pathItem)) continue;
    if (isObj(pathItem.trace))
      warn(`TRACE ${path} was left out, because TRACE isn't supported.`);
    for (const method of METHODS) {
      const op = pathItem[method];
      if (!isObj(op)) continue;
      const built = buildOperation(
        doc,
        path,
        method,
        pathItem,
        op,
        r,
        warn,
        swagger,
        options,
      );
      for (const [k, v] of built.pathVars)
        if (!pathVars.has(k) || (!pathVars.get(k) && v)) pathVars.set(k, v);
      built.authVars.forEach((v) => authVars.add(v));
      const id = uid();
      if (built.json !== undefined) bodies.set(id, built.json);
      const node: CollectionNode = {
        id,
        type: "request",
        request: { ...built.request, savedId: id },
      };
      if (!built.tag) {
        root.push(node);
        continue;
      }
      let folder = folders.get(built.tag);
      if (!folder) {
        folder = newFolder(built.tag);
        folders.set(built.tag, folder);
      }
      folder.children.push(node);
    }
  }

  const usedFolders = [...folders.values()].filter((f) => f.children.length);
  const variables: KeyValue[] = [row("baseUrl", baseUrl)];
  for (const [k, v] of pathVars) if (k !== "baseUrl") variables.push(row(k, v));
  for (const k of authVars) if (!pathVars.has(k)) variables.push(row(k, ""));

  return {
    collection: {
      id: uid(),
      type: "folder",
      name: title,
      ...docsFrom(info.description ?? info.summary),
      children: [...usedFolders, ...root],
    },
    environment: { name: title, variables },
    version,
    warnings,
    bodies,
  };
}

function docsFrom(description: unknown): { docs?: string } {
  const docs = str(description).trim();
  return docs ? { docs } : {};
}

function newFolder(name: string): CollectionFolder {
  return { id: uid(), type: "folder", name, children: [] };
}

// ---------- export ----------

export interface OpenApiExport {
  doc: Obj;
  warnings: string[];
}

/** {{baseUrl}}/users/{{id}} -> { server: "{{baseUrl}}", path: "/users/{{id}}" } */
export function splitServer(url: string): { server: string; path: string } {
  const { base } = splitUrl(url);
  const variable = /^\{\{\s*([\w.$-]+)\s*\}\}/.exec(base);
  if (variable)
    return {
      server: `{{${variable[1]}}}`,
      path: base.slice(variable[0].length) || "/",
    };
  const absolute = /^([a-z][\w+.-]*:\/\/[^/]*)(.*)$/i.exec(base);
  if (absolute) return { server: absolute[1], path: absolute[2] || "/" };
  return { server: "", path: base.startsWith("/") ? base : `/${base}` };
}

/** A server key as an OpenAPI server object. */
function serverObject(server: string, vars: Record<string, string>): Obj {
  const variable = /^\{\{([\w.$-]+)\}\}$/.exec(server);
  if (variable) {
    const name = variable[1];
    return {
      url: `{${name}}`,
      variables: { [name]: { default: vars[name] || "http://localhost" } },
    };
  }
  return { url: server || "/" };
}

const schemaFor = (value: unknown): Obj => {
  if (Array.isArray(value))
    return { type: "array", items: value.length ? schemaFor(value[0]) : {} };
  if (isObj(value))
    return {
      type: "object",
      properties: Object.fromEntries(
        Object.entries(value).map(([k, v]) => [k, schemaFor(v)]),
      ),
    };
  if (typeof value === "number")
    return { type: Number.isInteger(value) ? "integer" : "number" };
  if (typeof value === "boolean") return { type: "boolean" };
  return { type: "string" };
};

function exportBody(b: BodyConfig): Obj | undefined {
  const fields = (rows: KeyValue[]) => {
    const used = rows.filter((f) => f.key);
    return {
      schema: {
        type: "object",
        properties: Object.fromEntries(
          used.map((f) => [
            f.key,
            {
              type: "string",
              ...(f.type === "file" ? { format: "binary" } : {}),
              ...(f.description ? { description: f.description } : {}),
            },
          ]),
        ),
      },
      example: Object.fromEntries(
        used.filter((f) => f.type !== "file").map((f) => [f.key, f.value]),
      ),
    };
  };
  if (b.mode === "urlencoded")
    return {
      content: { "application/x-www-form-urlencoded": fields(b.urlencoded) },
    };
  if (b.mode === "form-data")
    return { content: { "multipart/form-data": fields(b.formData) } };
  if (b.mode === "graphql") {
    const example: unknown = JSON.parse(
      graphqlRequestBody({
        ...(b.graphql ?? emptyGraphql()),
        // Text that isn't JSON (e.g. with {{variables}}) is left out.
        ...(variablesError(b.graphql?.variables ?? "")
          ? { variables: "" }
          : {}),
      }),
    );
    return {
      content: {
        "application/json": { schema: schemaFor(example), example },
      },
    };
  }
  if (b.mode === "binary")
    return {
      content: {
        [b.binary?.type || "application/octet-stream"]: {
          schema: { type: "string", format: "binary" },
        },
      },
    };
  if (b.mode !== "raw") return undefined;
  if (b.rawLanguage === "json") {
    try {
      const example = JSON.parse(b.raw);
      return {
        content: {
          "application/json": { schema: schemaFor(example), example },
        },
      };
    } catch {
      return { content: { "application/json": { example: b.raw } } };
    }
  }
  const type = b.rawLanguage === "xml" ? "application/xml" : "text/plain";
  return {
    content: { [type]: { schema: { type: "string" }, example: b.raw } },
  };
}

const AUTH_SCHEMES: Record<string, Obj> = {
  bearerAuth: { type: "http", scheme: "bearer" },
  basicAuth: { type: "http", scheme: "basic" },
  digestAuth: { type: "http", scheme: "digest" },
};

/**
 * Build a basic OpenAPI 3.0 document from a collection: one operation per
 * request, tagged with its folder. `variables` (e.g. the active environment)
 * fill in server defaults.
 */
export function toOpenApi(
  collection: CollectionFolder,
  variables: Record<string, string> = {},
): OpenApiExport {
  const warnings: string[] = [];
  const requests: { request: RequestDraft; tag?: string }[] = [];
  const tagDocs = new Map<string, string>();
  const walk = (nodes: CollectionNode[], tag?: string) => {
    for (const n of nodes) {
      if (n.type === "folder") {
        if (n.docs) tagDocs.set(n.name, n.docs);
        walk(n.children, n.name);
      } else if (n.request.kind)
        warnings.push(
          `"${n.request.name}" was left out: OpenAPI can't describe ${n.request.kind === "grpc" ? "gRPC" : "WebSockets"}.`,
        );
      // Requests set to Inherit export the auth they would send with.
      else
        requests.push({
          request: withEffectiveAuth({ ...n.request, savedId: n.id }, [
            collection,
          ]),
          tag,
        });
    }
  };
  walk(collection.children);

  // The most used server becomes the document's; others go on operations.
  const counts = new Map<string, number>();
  for (const { request } of requests) {
    const { server } = splitServer(request.url);
    counts.set(server, (counts.get(server) ?? 0) + 1);
  }
  const main = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";

  const paths: Record<string, Obj> = {};
  const securitySchemes: Record<string, Obj> = {};
  const tags: string[] = [];
  const operationIds = new Set<string>();

  for (const { request, tag } of requests) {
    const { server, path: rawPath } = splitServer(request.url);
    const pathParams: string[] = [];
    const path = rawPath.replace(
      /\{\{\s*([\w.$-]+)\s*\}\}|:([A-Za-z_]\w*)/g,
      (_m, a: string, b: string) => {
        const name = a ?? b;
        if (!pathParams.includes(name)) pathParams.push(name);
        return `{${name}}`;
      },
    );
    const method = request.method.toLowerCase();
    const item = (paths[path] ??= {});
    if (item[method]) {
      warnings.push(
        `"${request.name}" was left out: ${request.method} ${path} is already used by another request.`,
      );
      continue;
    }

    let opId =
      request.name.replace(/[^\w]+/g, "_").replace(/^_+|_+$/g, "") || method;
    for (let n = 2, base = opId; operationIds.has(opId); n++)
      opId = `${base}_${n}`;
    operationIds.add(opId);

    const parameters: Obj[] = [
      ...pathParams.map((name) => ({
        name,
        in: "path",
        required: true,
        schema: { type: "string" },
        ...(variables[name] ? { example: variables[name] } : {}),
      })),
      ...request.params
        .filter((p) => p.key)
        .map((p) => ({
          name: p.key,
          in: "query",
          required: p.enabled,
          schema: { type: "string" },
          ...(p.value ? { example: p.value } : {}),
          ...(p.description ? { description: p.description } : {}),
        })),
      ...request.headers
        .filter(
          (h) => h.key && !/^(accept|content-type|authorization)$/i.test(h.key),
        )
        .map((h) => ({
          name: h.key,
          in: "header",
          required: h.enabled,
          schema: { type: "string" },
          ...(h.value ? { example: h.value } : {}),
          ...(h.description ? { description: h.description } : {}),
        })),
    ];

    const op: Obj = {
      operationId: opId,
      summary: request.name,
      ...(request.docs ? { description: request.docs } : {}),
      ...(tag ? { tags: [tag] } : {}),
      ...(parameters.length ? { parameters } : {}),
      responses: { "200": { description: "OK" } },
    };
    if (server !== main) op.servers = [serverObject(server, variables)];
    if (request.method !== "GET" && request.method !== "HEAD") {
      const body = exportBody(request.body);
      if (body) op.requestBody = body;
    }
    const a = request.auth;
    if (a.type === "bearer" || a.type === "basic" || a.type === "digest") {
      const name = `${a.type}Auth` as const;
      securitySchemes[name] = AUTH_SCHEMES[name];
      op.security = [{ [name]: [] }];
    } else if (a.type === "apikey") {
      const name = `apiKey_${a.addTo}_${a.key}`.replace(/[^\w.-]/g, "_");
      securitySchemes[name] = { type: "apiKey", in: a.addTo, name: a.key };
      op.security = [{ [name]: [] }];
    }
    if (tag && !tags.includes(tag)) tags.push(tag);
    item[method] = op;
  }

  const doc: Obj = {
    openapi: "3.0.3",
    info: {
      title: collection.name || "API",
      ...(collection.docs ? { description: collection.docs } : {}),
      version: "1.0.0",
    },
    servers: [serverObject(main, variables)],
    ...(tags.length
      ? {
          tags: tags.map((name) => {
            const description = tagDocs.get(name);
            return description ? { name, description } : { name };
          }),
        }
      : {}),
    paths,
    ...(Object.keys(securitySchemes).length
      ? { components: { securitySchemes } }
      : {}),
  };
  return { doc, warnings };
}
