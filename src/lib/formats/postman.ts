import type {
  Assertion,
  AuthConfig,
  BodyConfig,
  Capture,
  CollectionFolder,
  CollectionNode,
  HttpMethod,
  FileRef,
  KeyValue,
  OAuth2Auth,
  RawLanguage,
  RequestDraft,
  Scripts,
} from "../types";
import { HTTP_METHODS } from "../types";
import { parsePath } from "../assertions";
import { fromPostmanScript, toPostmanScript } from "./postmanScripts";
import { namedFileRef } from "../fileStore";
import { paramsFromUrl } from "../url";
import { newRequest, uid } from "../utils";
import { isDynamicVariable } from "../dynamicVariables";

/**
 * Convert collections to and from the Postman Collection v2.1 format.
 * https://schema.postman.com/collection/json/v2.1.0/draft-07/docs/index.html
 */

export const POSTMAN_SCHEMA =
  "https://schema.getpostman.com/json/collection/v2.1.0/collection.json";

interface PmKV {
  key: string;
  value?: string;
  disabled?: boolean;
  type?: string;
  description?: string;
  /** A form-data file field's path. */
  src?: string | string[] | null;
}

interface PmUrl {
  raw?: string;
  protocol?: string;
  host?: string | string[];
  port?: string;
  path?: string | string[];
  query?: PmKV[];
  hash?: string;
}

interface PmAuth {
  type: string;
  [scheme: string]: unknown;
}

interface PmBody {
  mode?: string;
  raw?: string;
  urlencoded?: PmKV[];
  formdata?: PmKV[];
  file?: { src?: string | null };
  graphql?: { query?: string; variables?: unknown };
  options?: { raw?: { language?: string } };
  disabled?: boolean;
}

interface PmRequest {
  method?: string;
  url?: string | PmUrl;
  header?: PmKV[] | string;
  auth?: PmAuth;
  body?: PmBody;
  description?: PmDescription;
}

/** Postman writes a description as text, or with its type. */
type PmDescription = string | { content?: string; type?: string };

interface PmEvent {
  listen?: string;
  script?: { type?: string; exec?: string[] | string };
}

interface PmItem {
  id?: string;
  name?: string;
  item?: PmItem[];
  request?: PmRequest | string;
  description?: PmDescription;
  /** Folder-level auth, inherited by the folder's requests. */
  auth?: PmAuth;
  /** Folder or request variables. */
  variable?: PmKV[];
  event?: PmEvent[];
  /** Saved examples. */
  response?: PmResponse[];
}

interface PmResponse {
  name?: string;
  status?: string;
  code?: number;
  header?: PmKV[] | string;
  body?: string;
  originalRequest?: PmRequest;
}

export interface PostmanCollection {
  info: {
    _postman_id?: string;
    name: string;
    schema: string;
    description?: PmDescription;
  };
  item: PmItem[];
  auth?: PmAuth;
  variable?: PmKV[];
  event?: PmEvent[];
}

// ---------- export ----------

const LISTEN = { pre: "prerequest", post: "test" } as const;

function ownScripts(scripts: Scripts | undefined): { event?: PmEvent[] } {
  const event = (["pre", "post"] as const).flatMap((phase) => {
    const code = scripts?.[phase];
    return code?.trim()
      ? [
          {
            listen: LISTEN[phase],
            script: {
              type: "text/javascript",
              exec: toPostmanScript(code).split("\n"),
            },
          },
        ]
      : [];
  });
  return event.length ? { event } : {};
}

/** Reads targets as assertions do: "res." is optional, paths use parsePath. */
function postmanTargetExpr(target: string): string {
  const t = target.trim().replace(/^res\./, "");
  if (t === "status") return "pm.response.code";
  if (t === "responseTime") return "pm.response.responseTime";
  if (t.startsWith("headers.")) {
    return `pm.response.headers.get(${JSON.stringify(t.slice("headers.".length))})`;
  }
  if (t === "body") return "pm.response.json()";
  if (t.startsWith("body.") || t.startsWith("body[")) {
    const keys = parsePath(t.slice("body".length));
    if (keys) {
      // A quoted index reads an array too, so every key is written the same way.
      const chain = keys.map((k) => `?.[${JSON.stringify(k)}]`).join("");
      return `pm.response.json()${chain}`;
    }
  }
  return `undefined /* unsupported target: ${target.trim().replaceAll("*/", "* /")} */`;
}

const NUMBER_TEXT = /^-?\d+(?:\.\d+)?$/;

/** An integer part past the safe range would be rounded. */
const isSafeNumber = (value: number): boolean =>
  Number.isSafeInteger(Math.trunc(value));

function expectedLiteral(raw: string): string {
  const trimmed = raw.trim();
  if (NUMBER_TEXT.test(trimmed)) {
    if (!isSafeNumber(Number(trimmed))) return JSON.stringify(raw);
    // A leading zero is a syntax error or octal in a literal.
    return /^-?0\d/.test(trimmed)
      ? `Number(${JSON.stringify(trimmed)})`
      : trimmed;
  }
  if (trimmed === "true" || trimmed === "false" || trimmed === "null") {
    return trimmed;
  }
  return JSON.stringify(raw);
}

/** An eq or neq test. As in the app, the value's type decides how it compares. */
function equalityTest(
  label: string,
  expr: string,
  raw: string,
  negate: boolean,
): string {
  const to = negate ? "to.not.eql" : "to.eql";
  const text = JSON.stringify(raw);
  const literal = expectedLiteral(raw);
  const trimmed = raw.trim();
  const unsafe = NUMBER_TEXT.test(trimmed) && !isSafeNumber(Number(trimmed));
  // These two are always numbers, so there is no type to check.
  const numeric =
    expr === "pm.response.code" || expr === "pm.response.responseTime";
  if (!unsafe && (literal === text || numeric))
    return `pm.test(${label}, () => { pm.expect(${expr}).${to}(${literal}); });`;
  // The response's big integers are already rounded here, so fail rather than
  // report a result that may be wrong.
  const guard = unsafe
    ? ` pm.expect(typeof actual === "number" && !Number.isSafeInteger(Math.trunc(actual)), "number too large to compare exactly").to.equal(false);`
    : "";
  const want =
    literal === text
      ? text
      : `typeof actual === "string" ? ${text} : ${literal}`;
  return `pm.test(${label}, () => { const actual = ${expr};${guard} pm.expect(actual).${to}(${want}); });`;
}

/** Keeps text on one line, so it can't end a // comment and become code. */
const commentText = (text: string): string =>
  text.replace(/[\r\n\u2028\u2029]+/g, " ");

function assertionToPostman(a: Assertion): string {
  const label = JSON.stringify(
    a.operator === "isDefined"
      ? `${a.target} isDefined`
      : `${a.target} ${a.operator} ${a.expected}`,
  );
  const expr = postmanTargetExpr(a.target);
  switch (a.operator) {
    case "eq":
      return equalityTest(label, expr, a.expected, false);
    case "neq":
      return equalityTest(label, expr, a.expected, true);
    case "gt":
      return `pm.test(${label}, () => { pm.expect(Number(${expr})).to.be.above(${Number(a.expected)}); });`;
    case "lt":
      return `pm.test(${label}, () => { pm.expect(Number(${expr})).to.be.below(${Number(a.expected)}); });`;
    case "contains":
      return `pm.test(${label}, () => { pm.expect(String(${expr} ?? "")).to.include(${JSON.stringify(a.expected)}); });`;
    case "matches":
      return `pm.test(${label}, () => { pm.expect(String(${expr} ?? "")).to.match(new RegExp(${JSON.stringify(a.expected)})); });`;
    case "isDefined":
      return `pm.test(${label}, () => { pm.expect(${expr}).to.not.be.undefined; });`;
    case "isType":
      return `pm.test(${label}, () => { pm.expect(${expr}).to.be.a(${JSON.stringify(a.expected)}); });`;
    case "matchesSchema":
      return `// Unsupported in automatic Postman export: ${commentText(a.target)} matchesSchema`;
  }
}

const CAPTURE_SETTER: Record<Capture["scope"], string> = {
  environment: "pm.environment.set",
  collection: "pm.collectionVariables.set",
  runtime: "pm.variables.set",
};

function ownRequestEvents(r: RequestDraft): { event?: PmEvent[] } {
  const base = ownScripts(r.scripts).event ?? [];
  const extraLines = [
    ...(r.assertions ?? []).filter((a) => a.enabled).map(assertionToPostman),
    ...(r.captures ?? [])
      .filter((c) => c.enabled && c.name.trim())
      .map(
        (c) =>
          `${CAPTURE_SETTER[c.scope]}(${JSON.stringify(c.name.trim())}, ${postmanTargetExpr(c.target)});`,
      ),
  ];
  if (!extraLines.length) return base.length ? { event: base } : {};
  const existing = base.find((e) => e.listen === "test");
  if (existing) {
    const prev = existing.script?.exec;
    const prevLines = Array.isArray(prev) ? prev : prev ? prev.split("\n") : [];
    return {
      event: base.map((e) =>
        e === existing
          ? {
              ...e,
              script: {
                type: "text/javascript",
                exec: [...prevLines, ...extraLines],
              },
            }
          : e,
      ),
    };
  }
  return {
    event: [
      ...base,
      {
        listen: "test",
        script: { type: "text/javascript", exec: extraLines },
      },
    ],
  };
}

const kv = (rows: KeyValue[]): PmKV[] =>
  rows
    .filter((r) => r.key || r.value)
    .map((r) => ({
      key: r.key,
      value: r.value,
      ...(r.enabled ? {} : { disabled: true }),
      ...(r.description ? { description: r.description } : {}),
    }));

function exportAuth(auth: AuthConfig): PmAuth {
  const s = (key: string, value: string) => ({ key, value, type: "string" });
  switch (auth.type) {
    case "bearer":
      return { type: "bearer", bearer: [s("token", auth.token)] };
    case "basic":
      return {
        type: "basic",
        basic: [s("username", auth.username), s("password", auth.password)],
      };
    case "digest":
      return {
        type: "digest",
        digest: [s("username", auth.username), s("password", auth.password)],
      };
    case "awsv4":
      return {
        type: "awsv4",
        awsv4: [
          s("accessKey", auth.accessKey),
          s("secretKey", auth.secretKey),
          s("sessionToken", auth.sessionToken),
          s("region", auth.region),
          s("service", auth.service),
        ],
      };
    case "oauth1":
      return {
        type: "oauth1",
        oauth1: [
          s("consumerKey", auth.consumerKey),
          s("consumerSecret", auth.consumerSecret),
          s("token", auth.token),
          s("tokenSecret", auth.tokenSecret),
          s("signatureMethod", auth.signatureMethod),
          s("version", "1.0"),
          s("realm", auth.realm),
          s("callback", auth.callback),
          s("verifier", auth.verifier),
          {
            key: "addParamsToHeader",
            value: auth.addTo === "header",
            type: "boolean",
          },
        ],
      };
    case "ntlm":
      return {
        type: "ntlm",
        ntlm: [
          s("username", auth.username),
          s("password", auth.password),
          s("domain", auth.domain),
          s("workstation", auth.workstation),
        ],
      };
    case "oauth2": {
      // Settings only: tokens are never exported.
      const grant =
        auth.grant === "password"
          ? "password_credentials"
          : auth.grant === "authorization_code"
            ? "authorization_code_with_pkce"
            : auth.grant;
      const fields: [string, string][] = [
        ["grant_type", grant],
        ["accessTokenUrl", auth.tokenUrl],
        ["authUrl", auth.authUrl],
        ["clientId", auth.clientId],
        ["clientSecret", auth.clientSecret],
        ["scope", auth.scope],
        ["audience", auth.audience],
        ["username", auth.username],
        ["password", auth.password],
        [
          "client_authentication",
          auth.clientAuth === "body" ? "body" : "header",
        ],
      ];
      return {
        type: "oauth2",
        oauth2: fields.filter(([, v]) => v).map(([k, v]) => s(k, v)),
      };
    }
    case "apikey":
      return {
        type: "apikey",
        apikey: [
          s("key", auth.key),
          s("value", auth.value),
          s("in", auth.addTo),
        ],
      };
    default:
      return { type: "noauth" };
  }
}

function exportBody(body: BodyConfig): PmBody | undefined {
  switch (body.mode) {
    case "raw":
      return {
        mode: "raw",
        raw: body.raw,
        options: { raw: { language: body.rawLanguage } },
      };
    case "urlencoded":
      return { mode: "urlencoded", urlencoded: kv(body.urlencoded) };
    case "form-data":
      return {
        mode: "formdata",
        formdata: body.formData
          .filter((r) => r.key || r.value || r.file)
          .map((r) =>
            r.type === "file"
              ? {
                  ...kv([{ ...r, value: "" }])[0],
                  key: r.key,
                  type: "file",
                  src: r.file?.name ?? "",
                }
              : { ...kv([r])[0], key: r.key, type: "text" },
          ),
      };
    case "binary":
      return { mode: "file", file: { src: body.binary?.name ?? "" } };
    case "graphql":
      // Postman has no operation name; it's left to the server.
      return {
        mode: "graphql",
        graphql: {
          query: body.graphql?.query ?? "",
          variables: body.graphql?.variables ?? "",
        },
      };
    default:
      return undefined;
  }
}

function exportRequest(r: RequestDraft): PmRequest {
  const body = exportBody(r.body);
  return {
    method: r.method,
    header: kv(r.headers),
    url: { raw: r.url, query: kv(r.params) },
    // In Postman a request without auth inherits its parent's.
    ...(r.auth.type === "inherit" ? {} : { auth: exportAuth(r.auth) }),
    ...(body ? { body } : {}),
    ...(r.docs ? { description: r.docs } : {}),
  };
}

function exportExamples(r: RequestDraft): { response?: PmResponse[] } {
  if (!r.examples?.length) return {};
  return {
    response: r.examples.map((e) => ({
      name: e.name,
      originalRequest: exportRequest(r),
      status: e.statusText,
      code: e.status,
      header: e.headers.map(([key, value]) => ({ key, value })),
      body: e.body,
    })),
  };
}

function importExamples(
  list: PmResponse[] | undefined,
): Pick<RequestDraft, "examples"> {
  if (!Array.isArray(list)) return {};
  const examples = list
    .filter((x) => x && typeof x.body !== "object")
    .map((x) => ({
      id: uid(),
      name: str(x.name) || "Example",
      status: Number(x.code) || 200,
      statusText: str(x.status),
      headers: Array.isArray(x.header)
        ? x.header.map((h): [string, string] => [str(h.key), str(h.value)])
        : [],
      body: str(x.body),
    }));
  return examples.length ? { examples } : {};
}

/** A folder's or collection's own auth, if it sets one. */
const ownAuth = (f: CollectionFolder): { auth?: PmAuth } =>
  f.auth && f.auth.type !== "inherit" ? { auth: exportAuth(f.auth) } : {};

/** Variables, without the values of secret ones. */
function ownVariables(list: KeyValue[] | undefined): { variable?: PmKV[] } {
  const variable = (list ?? [])
    .filter((v) => v.key)
    .map((v) => ({
      key: v.key,
      value: v.secret ? "" : v.value,
      ...(v.secret ? { type: "secret" } : {}),
      ...(v.enabled ? {} : { disabled: true }),
      ...(v.description ? { description: v.description } : {}),
    }));
  return variable.length ? { variable } : {};
}

/** A Postman collection has no way to hold a gRPC request. */
const exportable = (n: CollectionNode) =>
  n.type === "folder" || n.request.kind !== "grpc";

function exportNode(n: CollectionNode): PmItem {
  return n.type === "folder"
    ? {
        id: n.id,
        name: n.name,
        ...(n.docs ? { description: n.docs } : {}),
        item: n.children.filter(exportable).map(exportNode),
        ...ownAuth(n),
        ...ownVariables(n.variables),
        ...ownScripts(n.scripts),
      }
    : {
        id: n.id,
        name: n.request.name,
        request: exportRequest(n.request),
        ...exportExamples(n.request),
        ...ownVariables(n.request.variables),
        ...ownRequestEvents(n.request),
      };
}

export function toPostman(collection: CollectionFolder): PostmanCollection {
  return {
    info: {
      _postman_id: collection.id,
      name: collection.name,
      schema: POSTMAN_SCHEMA,
      ...(collection.docs ? { description: collection.docs } : {}),
    },
    item: collection.children.filter(exportable).map(exportNode),
    ...ownAuth(collection),
    ...ownVariables(collection.variables),
    ...ownScripts(collection.scripts),
  };
}

// ---------- import ----------

const str = (v: unknown): string =>
  v === undefined || v === null ? "" : String(v);

/** The first of these descriptions that says something. */
function importDocs(...found: (PmDescription | undefined)[]): {
  docs?: string;
} {
  for (const d of found) {
    const text = typeof d === "string" ? d : str(d?.content);
    if (text) return { docs: text };
  }
  return {};
}

const rows = (list: PmKV[] | undefined): KeyValue[] =>
  (Array.isArray(list) ? list : [])
    .filter((x) => x && typeof x === "object")
    .map((x) => ({
      id: uid(),
      key: str(x.key),
      value: str(x.value),
      enabled: !x.disabled,
      ...(x.description ? { description: str(x.description) } : {}),
    }));

/** A folder's, collection's or request's variables, if it has any. */
function importVariables(list: PmKV[] | undefined): {
  variables?: KeyValue[];
} {
  const variables = rows(list)
    .filter((v) => v.key)
    .map((v, i) => {
      const secret = list!.filter((x) => str(x?.key))[i].type === "secret";
      return secret ? { ...v, secret } : v;
    });
  return variables.length ? { variables } : {};
}

/** Read a Postman auth scheme's [{key, value}] list into a map. */
function authParams(auth: PmAuth, scheme: string): Record<string, string> {
  const list = auth[scheme];
  const out: Record<string, string> = {};
  if (Array.isArray(list)) {
    for (const p of list as PmKV[]) out[p.key] = str(p.value);
  } else if (list && typeof list === "object") {
    // v2.0 stored these as plain objects.
    for (const [k, v] of Object.entries(list)) out[k] = str(v);
  }
  return out;
}

/**
 * An item's auth. Postman items with no auth or `inherit` use their parent's,
 * which Echoyard keeps as Inherit, so the auth stays on the folder.
 */
const GRANTS: Record<string, OAuth2Auth["grant"]> = {
  client_credentials: "client_credentials",
  password_credentials: "password",
  authorization_code: "authorization_code",
  authorization_code_with_pkce: "authorization_code",
};

function importOAuth(auth: PmAuth, warn: (m: string) => void): AuthConfig {
  const p = authParams(auth, "oauth2");
  // Postman leaves the grant out for its default, authorization code.
  const grant = GRANTS[p.grant_type || "authorization_code"];
  if (!grant || !p.accessTokenUrl) {
    // All that's left of it is a token someone fetched.
    if (p.accessToken) return { type: "bearer", token: p.accessToken };
    warn(
      grant
        ? "OAuth 2.0 auth has no token URL, so it was set to No Auth"
        : `The OAuth 2.0 ${p.grant_type} grant isn't supported, so it was set to No Auth`,
    );
    return { type: "none" };
  }
  return {
    type: "oauth2",
    grant,
    tokenUrl: p.accessTokenUrl,
    authUrl: p.authUrl ?? "",
    clientId: p.clientId ?? "",
    clientSecret: p.clientSecret ?? "",
    scope: p.scope ?? "",
    audience: p.audience ?? "",
    username: p.username ?? "",
    password: p.password ?? "",
    clientAuth: p.client_authentication === "body" ? "body" : "basic",
  };
}

function importAuth(
  auth: PmAuth | undefined,
  warn: (m: string) => void,
): AuthConfig {
  if (!auth || auth.type === "inherit") return { type: "inherit" };
  if (auth.type === "noauth") return { type: "none" };
  if (auth.type === "bearer") {
    return { type: "bearer", token: authParams(auth, "bearer").token ?? "" };
  }
  if (auth.type === "basic") {
    const p = authParams(auth, "basic");
    return {
      type: "basic",
      username: p.username ?? "",
      password: p.password ?? "",
    };
  }
  if (auth.type === "digest") {
    const p = authParams(auth, "digest");
    return {
      type: "digest",
      username: p.username ?? "",
      password: p.password ?? "",
    };
  }
  if (auth.type === "awsv4") {
    const p = authParams(auth, "awsv4");
    return {
      type: "awsv4",
      accessKey: p.accessKey ?? "",
      secretKey: p.secretKey ?? "",
      sessionToken: p.sessionToken ?? "",
      region: p.region ?? "",
      service: p.service ?? "",
    };
  }
  if (auth.type === "oauth2") return importOAuth(auth, warn);
  if (auth.type === "oauth1") {
    const p = authParams(auth, "oauth1");
    const method = (p.signatureMethod ?? "").toUpperCase();
    if (method && !["HMAC-SHA1", "HMAC-SHA256", "PLAINTEXT"].includes(method))
      warn(
        `OAuth 1.0 signature method ${method} isn't supported, so HMAC-SHA1 is used`,
      );
    return {
      type: "oauth1",
      consumerKey: p.consumerKey ?? "",
      consumerSecret: p.consumerSecret ?? "",
      token: p.token ?? "",
      tokenSecret: p.tokenSecret ?? "",
      signatureMethod:
        method === "HMAC-SHA256" || method === "PLAINTEXT"
          ? method
          : "HMAC-SHA1",
      callback: p.callback ?? "",
      verifier: p.verifier ?? "",
      realm: p.realm ?? "",
      // Postman puts them in the header unless told otherwise.
      addTo: p.addParamsToHeader === "false" ? "query" : "header",
    };
  }
  if (auth.type === "ntlm") {
    const p = authParams(auth, "ntlm");
    return {
      type: "ntlm",
      username: p.username ?? "",
      password: p.password ?? "",
      domain: p.domain ?? "",
      workstation: p.workstation ?? "",
    };
  }
  if (auth.type === "apikey") {
    const p = authParams(auth, "apikey");
    return {
      type: "apikey",
      key: p.key ?? "",
      value: p.value ?? "",
      addTo: p.in === "query" ? "query" : "header",
    };
  }
  warn(`Auth type "${auth.type}" isn't supported, so it was set to No Auth`);
  return { type: "none" };
}

function importUrl(url: string | PmUrl | undefined): {
  raw: string;
  query?: PmKV[];
} {
  if (!url) return { raw: "" };
  if (typeof url === "string") return { raw: url };
  if (url.raw) return { raw: url.raw, query: url.query };
  // Build from parts when raw is missing.
  const host = Array.isArray(url.host) ? url.host.join(".") : (url.host ?? "");
  const path = Array.isArray(url.path) ? url.path.join("/") : (url.path ?? "");
  const query = (url.query ?? [])
    .filter((q) => !q.disabled)
    .map((q) => (q.value ? `${q.key}=${q.value}` : q.key))
    .join("&");
  const raw =
    (url.protocol ? `${url.protocol}://` : "") +
    host +
    (url.port ? `:${url.port}` : "") +
    (path ? `/${path}` : "") +
    (query ? `?${query}` : "") +
    (url.hash ? `#${url.hash}` : "");
  return { raw, query: url.query };
}

function importBody(
  body: PmBody | undefined,
  warn: (m: string) => void,
  name: string,
): BodyConfig {
  const base: BodyConfig = {
    mode: "none",
    raw: "",
    rawLanguage: "json",
    formData: [],
    urlencoded: [],
  };
  if (!body || body.disabled || !body.mode) return base;
  switch (body.mode) {
    case "raw": {
      const lang = body.options?.raw?.language;
      const rawLanguage: RawLanguage =
        lang === "xml" || lang === "html"
          ? "xml"
          : lang === "json"
            ? "json"
            : "text";
      return { ...base, mode: "raw", raw: str(body.raw), rawLanguage };
    }
    case "urlencoded":
      return { ...base, mode: "urlencoded", urlencoded: rows(body.urlencoded) };
    case "graphql": {
      const variables = body.graphql?.variables;
      return {
        ...base,
        mode: "graphql",
        graphql: {
          query: str(body.graphql?.query),
          variables:
            variables && typeof variables === "object"
              ? JSON.stringify(variables, null, 2)
              : str(variables),
          operationName: "",
        },
      };
    }
    case "formdata": {
      const all = Array.isArray(body.formdata) ? body.formdata : [];
      const formData = rows(all).map((row, i) =>
        all[i]?.type === "file"
          ? {
              ...row,
              value: "",
              type: "file" as const,
              file: fileRef(all[i].src),
            }
          : row,
      );
      const files = formData.filter((f) => f.type === "file").length;
      if (files)
        warn(
          `"${name}": choose the file again for ${files} file field(s) in form-data`,
        );
      return { ...base, mode: "form-data", formData };
    }
    case "file":
      warn(`"${name}": choose the file again for the binary body`);
      return { ...base, mode: "binary", binary: fileRef(body.file?.src) };
    default:
      warn(
        `"${name}": body mode "${body.mode}" isn't supported, so the body was dropped`,
      );
      return base;
  }
}

/** A file named in an export, without its bytes. */
const fileRef = (src: unknown): FileRef =>
  namedFileRef(Array.isArray(src) ? str(src[0]) : str(src));

interface ImportContext {
  warn: (m: string) => void;
  /** Scripts imported, and how many of them had to be commented out. */
  scripts: { count: number; disabled: number };
}

/** The pre-request and test scripts that have code in them. */
function importScripts(
  events: PmEvent[] | undefined,
  ctx: ImportContext,
): { scripts?: Scripts } {
  const scripts: Scripts = {};
  for (const phase of ["pre", "post"] as const) {
    const code = (Array.isArray(events) ? events : [])
      .filter((e) => e?.listen === LISTEN[phase])
      .map((e) => {
        const exec = e.script?.exec;
        return Array.isArray(exec) ? exec.join("\n") : str(exec);
      })
      .filter((c) => c.trim() !== "");
    if (!code.length) continue;
    const result = fromPostmanScript(code.join("\n"));
    scripts[phase] = result.code;
    ctx.scripts.count++;
    if (result.disabled) ctx.scripts.disabled++;
  }
  return scripts.pre || scripts.post ? { scripts } : {};
}

function importRequest(item: PmItem, ctx: ImportContext): RequestDraft {
  const warn = ctx.warn;
  const name = item.name || "Untitled request";
  const req: PmRequest =
    typeof item.request === "string"
      ? { url: item.request }
      : (item.request ?? {});
  const method = str(req.method || "GET").toUpperCase();
  if (!HTTP_METHODS.includes(method as HttpMethod)) {
    warn(
      `"${name}": method ${method} isn't supported, so it was changed to GET`,
    );
  }
  const { raw, query } = importUrl(req.url);
  // Params: take the URL's enabled ones, plus disabled ones from Postman.
  const disabled = rows(query).filter((q) => !q.enabled);
  const headers = Array.isArray(req.header) ? rows(req.header) : [];

  return newRequest({
    name,
    method: HTTP_METHODS.includes(method as HttpMethod)
      ? (method as HttpMethod)
      : "GET",
    url: raw,
    params: paramsFromUrl(raw, disabled),
    headers,
    auth: importAuth(req.auth, warn),
    body: importBody(req.body, warn, name),
    ...importVariables(item.variable),
    ...importScripts(item.event, ctx),
    ...importDocs(req.description, item.description),
    ...importExamples(item.response),
  });
}

/** A folder's or collection's auth, left unset when it inherits. */
function folderAuth(
  auth: PmAuth | undefined,
  warn: (m: string) => void,
): { auth?: AuthConfig } {
  const a = importAuth(auth, warn);
  return a.type === "inherit" ? {} : { auth: a };
}

function importItems(items: PmItem[], ctx: ImportContext): CollectionNode[] {
  return items.map((item): CollectionNode => {
    if (Array.isArray(item.item)) {
      const auth = folderAuth(item.auth, ctx.warn);
      return {
        id: uid(),
        type: "folder",
        name: item.name || "Folder",
        ...importDocs(item.description),
        children: importItems(item.item, ctx),
        ...auth,
        ...importVariables(item.variable),
        ...importScripts(item.event, ctx),
      };
    }
    const id = uid();
    return {
      id,
      type: "request",
      request: { ...importRequest(item, ctx), savedId: id },
    };
  });
}

/** `{{$name}}` placeholders in the collection that aren't built in. */
function unknownDynamicVariables(data: unknown): string[] {
  const names = new Set<string>();
  for (const m of JSON.stringify(data).matchAll(/\{\{\s*(\$[\w.-]+)\s*\}\}/g))
    if (!isDynamicVariable(m[1])) names.add(m[1]);
  return [...names].sort();
}

export interface ImportResult {
  collection: CollectionFolder;
  warnings: string[];
}

/** Parse a Postman v2.0/v2.1 collection. Throws with a readable message. */
export function fromPostman(json: unknown): ImportResult {
  const data = json as Partial<PostmanCollection>;
  if (
    !data ||
    typeof data !== "object" ||
    !data.info ||
    !Array.isArray(data.item)
  ) {
    throw new Error(
      'This isn\'t a Postman collection (expected "info" and "item").',
    );
  }
  const schema = str(data.info.schema);
  if (schema && !/collection\/v2\.[01]/.test(schema)) {
    throw new Error(
      `Unsupported Postman schema: ${schema}. Export as Collection v2.1.`,
    );
  }
  const warnings: string[] = [];
  const warn = (m: string) => warnings.push(m);
  const ctx: ImportContext = { warn, scripts: { count: 0, disabled: 0 } };
  const own = importScripts(data.event, ctx);
  const auth = folderAuth(data.auth, warn);
  const children = importItems(data.item, ctx);
  const { count, disabled } = ctx.scripts;
  if (count > disabled)
    warn(
      `${count - disabled} script(s) were imported. They run when you send, so read them first`,
    );
  if (disabled)
    warn(
      `${disabled} script(s) use Postman features Echoyard doesn't have, so they were commented out`,
    );
  const unknown = unknownDynamicVariables(data);
  if (unknown.length)
    warn(
      `Dynamic variables Echoyard doesn't have are sent as text: ${unknown.map((n) => `{{${n}}}`).join(", ")}`,
    );
  return {
    collection: {
      id: uid(),
      type: "folder",
      name: str(data.info.name) || "Imported collection",
      children,
      ...importDocs(data.info.description),
      ...auth,
      ...importVariables(data.variable),
      ...own,
    },
    warnings,
  };
}
