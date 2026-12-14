import { parse, stringify } from "yaml";
import {
  ASSERT_OPERATORS,
  HTTP_METHODS,
  type Assertion,
  type AssertOperator,
  type AuthConfig,
  type BodyConfig,
  type CollectionFolder,
  type Environment,
  type FileRef,
  type HttpMethod,
  type KeyValue,
  type RequestDraft,
  type OAuth2Auth,
  type Scripts,
} from "../types";
import { paramsFromUrl, splitUrl, urlWithParams } from "../url";
import { isCredentialHeader, keptInFiles } from "./secrets";

/**
 * How the workspace folder's files (#51) look: OpenCollection YAML, one file
 * per request, folder, collection and environment.
 *
 * What OpenCollection has no place for (Echoyard's ids and a few options) goes
 * in a comment on the first line, so the YAML itself stays valid for other
 * tools. Keys Echoyard doesn't model are kept when a file is rewritten.
 * Secrets are never written (see ./secrets).
 */

export type Doc = Record<string, unknown>;

export interface Meta {
  id?: string;
  [key: string]: unknown;
}

export interface FileContent {
  meta: Meta;
  doc: Doc;
}

export const OPENCOLLECTION_VERSION = "1.0.0";

const META_LINE = /^# echoyard: (\{.*\})[ \t]*\r?$/;

export const isObj = (v: unknown): v is Doc =>
  !!v && typeof v === "object" && !Array.isArray(v);

const obj = (v: unknown): Doc => (isObj(v) ? v : {});
const list = (v: unknown): Doc[] => (Array.isArray(v) ? v.filter(isObj) : []);
const str = (v: unknown): string =>
  typeof v === "string"
    ? v
    : typeof v === "number" || typeof v === "boolean"
      ? String(v)
      : "";

/** `value` as `key: value`, or nothing when it is empty. */
const opt = (key: string, value: unknown): Doc =>
  value === undefined || value === "" || value === false
    ? {}
    : { [key]: value };

/** A copy of `o` with `key` set, or removed when `value` is undefined. */
function put(o: Doc, key: string, value: unknown): Doc {
  const next = { ...o };
  if (value === undefined) delete next[key];
  else next[key] = value;
  return next;
}

/** Set `key`, or remove it when the section ends up empty. */
const section = (o: Doc, key: string, value: Doc): Doc =>
  put(o, key, Object.keys(value).length ? value : undefined);

/** Parse a file. Throws when it isn't a YAML mapping. */
export function readContent(text: string): FileContent {
  const clean = text.replace(/^﻿/, "");
  const doc = parse(clean) as unknown;
  if (!isObj(doc)) throw new Error("It isn't a YAML mapping.");
  let meta: Meta = {};
  const found = clean.split("\n", 1)[0].match(META_LINE);
  if (found) {
    try {
      const json = JSON.parse(found[1]) as unknown;
      if (isObj(json)) meta = json;
    } catch {
      // A damaged comment only costs the ids and options in it.
    }
  }
  return { meta, doc };
}

export const writeContent = ({ meta, doc }: FileContent): string =>
  `# echoyard: ${JSON.stringify(meta)}\n${stringify(doc, { lineWidth: 0 })}`;

// Rows.

const rowExtras = (r: KeyValue): Doc => ({
  ...opt("description", r.description),
  ...opt("disabled", !r.enabled),
});

const rowFrom = (item: Doc, id: string): KeyValue => ({
  id,
  key: str(item.name),
  value: str(item.value),
  enabled: item.disabled !== true,
  ...(typeof item.description === "string" && item.description
    ? { description: item.description }
    : {}),
});

const headerToDoc = (h: KeyValue): Doc => ({
  name: h.key,
  value: isCredentialHeader(h.key) ? keptInFiles(h.value) : h.value,
  ...rowExtras(h),
});

const variableToDoc = (v: KeyValue): Doc => ({
  name: v.key,
  ...(v.secret ? { secret: true } : { value: v.value }),
  ...rowExtras(v),
});

const variablesFrom = (items: unknown, owner: string): KeyValue[] =>
  list(items).map((item, i) => ({
    ...rowFrom(item, `${owner}:v:${i}`),
    ...(item.secret === true ? { secret: true, value: "" } : {}),
  }));

/** Rows that say nothing aren't worth a line in a file. */
const filled = (rows: KeyValue[]) => rows.filter((r) => r.key || r.value);

// Auth.

const SUPPORTED_AUTH = [
  "bearer",
  "basic",
  "digest",
  "apikey",
  "awsv4",
  "oauth2",
];

const FLOWS = {
  client_credentials: "client_credentials",
  password: "resource_owner_password_credentials",
  authorization_code: "authorization_code",
} as const;

const grantFor = (flow: unknown): OAuth2Auth["grant"] | undefined =>
  (Object.keys(FLOWS) as OAuth2Auth["grant"][]).find((g) => FLOWS[g] === flow);

/** Where OpenCollection has no `audience`, it's an additional parameter. */
const isAudience = (p: Doc) => p.name === "audience";

/** `existing` is what the file had, for the settings Echoyard doesn't use. */
function oauthToDoc(auth: OAuth2Auth, existing: unknown): Doc {
  const flow = FLOWS[auth.grant];
  const old = obj(existing);
  const kept: Doc = old.type === "oauth2" && old.flow === flow ? old : {};
  const more = obj(kept.additionalParameters);
  const requests = { ...more };
  const phase =
    auth.grant === "authorization_code"
      ? "authorizationRequest"
      : "accessTokenRequest";
  const params = list(more[phase]).filter((p) => !isAudience(p));
  if (auth.audience)
    params.push({
      name: "audience",
      value: auth.audience,
      placement: phase === "authorizationRequest" ? "query" : "body",
    });
  if (params.length) requests[phase] = params;
  else delete requests[phase];
  let doc: Doc = {
    ...kept,
    type: "oauth2",
    flow,
    accessTokenUrl: auth.tokenUrl,
    credentials: {
      clientId: auth.clientId,
      clientSecret: keptInFiles(auth.clientSecret),
      placement: auth.clientAuth === "body" ? "body" : "basic_auth_header",
    },
  };
  doc = put(
    doc,
    "authorizationUrl",
    auth.grant === "authorization_code" ? auth.authUrl : undefined,
  );
  doc = put(
    doc,
    "resourceOwner",
    auth.grant === "password"
      ? { username: auth.username, password: keptInFiles(auth.password) }
      : undefined,
  );
  doc = put(doc, "scope", auth.scope || undefined);
  return put(
    doc,
    "additionalParameters",
    Object.keys(requests).length ? requests : undefined,
  );
}

function oauthFrom(a: Doc): AuthConfig | undefined {
  const grant = grantFor(a.flow);
  if (!grant) return undefined;
  const credentials = obj(a.credentials);
  const owner = obj(a.resourceOwner);
  const more = obj(a.additionalParameters);
  const audience = [
    ...list(more.accessTokenRequest),
    ...list(more.authorizationRequest),
  ].find(isAudience);
  return {
    type: "oauth2",
    grant,
    tokenUrl: str(a.accessTokenUrl),
    authUrl: str(a.authorizationUrl),
    clientId: str(credentials.clientId),
    clientSecret: str(credentials.clientSecret),
    scope: str(a.scope),
    audience: str(audience?.value),
    username: str(owner.username),
    password: str(owner.password),
    clientAuth: credentials.placement === "body" ? "body" : "basic",
  };
}

function authToDoc(
  auth: AuthConfig,
  existing: unknown,
): Doc | "inherit" | undefined {
  switch (auth.type) {
    case "oauth2":
      return oauthToDoc(auth, existing);
    case "none":
      return undefined;
    case "inherit":
      return "inherit";
    case "bearer":
      return { type: "bearer", token: keptInFiles(auth.token) };
    case "basic":
    case "digest":
      return {
        type: auth.type,
        username: auth.username,
        password: keptInFiles(auth.password),
      };
    case "apikey":
      return {
        type: "apikey",
        key: auth.key,
        value: keptInFiles(auth.value),
        placement: auth.addTo,
      };
    case "awsv4":
      return {
        type: "awsv4",
        accessKeyId: auth.accessKey,
        secretAccessKey: keptInFiles(auth.secretKey),
        ...opt("sessionToken", keptInFiles(auth.sessionToken)),
        ...opt("region", auth.region),
        ...opt("service", auth.service),
      };
  }
}

function authFrom(value: unknown): AuthConfig | undefined {
  if (value === "inherit") return { type: "inherit" };
  const a = obj(value);
  switch (a.type) {
    case "oauth2":
      return oauthFrom(a);
    case "bearer":
      return { type: "bearer", token: str(a.token) };
    case "basic":
    case "digest":
      return {
        type: a.type,
        username: str(a.username),
        password: str(a.password),
      };
    case "apikey":
      return {
        type: "apikey",
        key: str(a.key),
        value: str(a.value),
        addTo: a.placement === "query" ? "query" : "header",
      };
    case "awsv4":
      return {
        type: "awsv4",
        accessKey: str(a.accessKeyId),
        secretKey: str(a.secretAccessKey),
        sessionToken: str(a.sessionToken),
        region: str(a.region),
        service: str(a.service),
      };
    default:
      return undefined;
  }
}

/** The auth type in `value` that Echoyard can't use, if it is one. */
export function unsupportedAuth(value: unknown): string | undefined {
  const { type, flow } = obj(value);
  if (typeof type !== "string") return undefined;
  if (!SUPPORTED_AUTH.includes(type)) return type;
  return type === "oauth2" && !grantFor(flow)
    ? `${type} ${str(flow)}`
    : undefined;
}

/** Set `auth` on a section, leaving a kind Echoyard can't show where it is. */
const putAuth = (o: Doc, auth: AuthConfig | undefined): Doc => {
  const value = auth ? authToDoc(auth, o.auth) : undefined;
  if (value === undefined && unsupportedAuth(o.auth)) return o;
  return put(o, "auth", value);
};

// Bodies.

interface FileMeta {
  id: string;
  size: number;
}

const fileMeta = (file: FileRef): FileMeta => ({
  id: file.id,
  size: file.size,
});

function fileFrom(
  saved: unknown,
  name: string,
  type: string,
  fallbackId: string,
): FileRef {
  const m = obj(saved);
  return {
    id: typeof m.id === "string" ? m.id : fallbackId,
    name,
    size: typeof m.size === "number" ? m.size : 0,
    type,
  };
}

function bodyToDoc(body: BodyConfig): { doc?: Doc; files?: Doc } {
  switch (body.mode) {
    case "raw":
      return { doc: { type: body.rawLanguage, data: body.raw } };
    case "urlencoded":
      return {
        doc: {
          type: "form-urlencoded",
          data: filled(body.urlencoded).map((r) => ({
            name: r.key,
            value: r.value,
            ...rowExtras(r),
          })),
        },
      };
    case "form-data": {
      const files: Doc = {};
      const data = filled(body.formData).map((r, i) => {
        if (r.type !== "file")
          return {
            name: r.key,
            type: "text",
            value: r.value,
            ...rowExtras(r),
          };
        if (r.file) files[i] = fileMeta(r.file);
        return {
          name: r.key,
          type: "file",
          value: r.file?.name ?? "",
          ...opt("contentType", r.file?.type),
          ...rowExtras(r),
        };
      });
      return { doc: { type: "multipart-form", data }, files };
    }
    case "binary":
      return {
        doc: {
          type: "file",
          data: body.binary
            ? [
                {
                  filePath: body.binary.name,
                  contentType: body.binary.type,
                  selected: true,
                },
              ]
            : [],
        },
        files: body.binary ? { binary: fileMeta(body.binary) } : {},
      };
    default:
      return {};
  }
}

function bodyFrom(value: unknown, meta: Meta, owner: string): BodyConfig {
  const body: BodyConfig = {
    mode: "none",
    raw: "",
    rawLanguage: "json",
    formData: [],
    urlencoded: [],
  };
  const b = obj(value);
  const files = obj(meta.files);
  switch (b.type) {
    case "json":
    case "xml":
    case "text":
      return { ...body, mode: "raw", raw: str(b.data), rawLanguage: b.type };
    case "sparql":
      return {
        ...body,
        mode: "raw",
        raw: str(b.data),
        rawLanguage: "text",
      };
    case "form-urlencoded":
      return {
        ...body,
        mode: "urlencoded",
        urlencoded: list(b.data).map((r, i) => rowFrom(r, `${owner}:u:${i}`)),
      };
    case "multipart-form":
      return {
        ...body,
        mode: "form-data",
        formData: list(b.data).map((r, i) => {
          const row = rowFrom(r, `${owner}:f:${i}`);
          if (r.type !== "file") return row;
          const name = str(r.value);
          return {
            ...row,
            value: "",
            type: "file" as const,
            ...(name
              ? {
                  file: fileFrom(
                    files[i],
                    name,
                    str(r.contentType),
                    `${owner}:file:${i}`,
                  ),
                }
              : {}),
          };
        }),
      };
    case "file": {
      const all = list(b.data);
      const chosen = all.find((f) => f.selected === true) ?? all[0];
      return {
        ...body,
        mode: "binary",
        ...(chosen
          ? {
              binary: fileFrom(
                files.binary,
                str(chosen.filePath),
                str(chosen.contentType),
                `${owner}:file`,
              ),
            }
          : {}),
      };
    }
    default:
      return body;
  }
}

// Scripts.

const SCRIPT_TYPES = { pre: "before-request", post: "after-response" } as const;

/** Set the two kinds Echoyard runs, leaving any others in the file. */
function putScripts(o: Doc, scripts: Scripts | undefined): Doc {
  const ours = (["pre", "post"] as const).flatMap((phase) =>
    scripts?.[phase]?.trim()
      ? [{ type: SCRIPT_TYPES[phase], code: scripts[phase] }]
      : [],
  );
  const others = list(o.scripts).filter(
    (s) => !Object.values(SCRIPT_TYPES).includes(s.type as never),
  );
  const all = [...ours, ...others];
  return put(o, "scripts", all.length ? all : undefined);
}

function scriptsFrom(value: unknown): { scripts?: Scripts } {
  const scripts: Scripts = {};
  for (const phase of ["pre", "post"] as const) {
    const code = list(value)
      .filter((s) => s.type === SCRIPT_TYPES[phase])
      .map((s) => str(s.code))
      .filter((c) => c.trim())
      .join("\n");
    if (code) scripts[phase] = code;
  }
  return scripts.pre || scripts.post ? { scripts } : {};
}

/** Script stages in a file that Echoyard doesn't run. */
export const unsupportedScripts = (value: unknown): string[] =>
  list(value)
    .map((s) => str(s.type))
    .filter((t) => !Object.values(SCRIPT_TYPES).includes(t as never));

// Requests.

const assertionToDoc = (a: Assertion): Doc => ({
  expression: a.target,
  operator: a.operator,
  value: a.expected,
  ...opt("disabled", !a.enabled),
});

const assertionsFrom = (value: unknown, owner: string): Assertion[] =>
  list(value)
    .filter((a) => ASSERT_OPERATORS.includes(a.operator as AssertOperator))
    .map((a, i) => ({
      id: `${owner}:a:${i}`,
      enabled: a.disabled !== true,
      target: str(a.expression),
      operator: a.operator as AssertOperator,
      expected: str(a.value),
    }));

/** Whether a file describes a request Echoyard can show. */
export const isRequestDoc = (doc: Doc): boolean =>
  isObj(doc.http) || isObj(doc.graphql) || isObj(doc.websocket);

/** The part of a file that describes the request itself. */
export const requestSection = (doc: Doc): Doc =>
  obj(doc.http ?? doc.graphql ?? doc.websocket);

/** A WebSocket's message (#57), keeping its type while the text is the same. */
function putMessage(section: Doc, message: string | undefined): Doc {
  const before = obj(section.message);
  if (!message)
    // A shape Echoyard doesn't read (a list of them, say) stays.
    return isObj(section.message)
      ? put(section, "message", undefined)
      : section;
  if (before.data === message) return section;
  return put(section, "message", {
    type: /^\s*[[{]/.test(message) ? "json" : "text",
    data: message,
  });
}

export function requestToContent(
  id: string,
  request: RequestDraft,
  seq: number | undefined,
  existing: Doc = {},
): FileContent {
  const socket = request.kind === "websocket";
  const graphql = !socket && request.body.mode === "graphql";
  const key = socket ? "websocket" : graphql ? "graphql" : "http";
  const meta: Meta = {
    id,
    ...(request.sendCookies === false ? { sendCookies: false } : {}),
    ...(request.skipTlsVerify ? { skipTlsVerify: true } : {}),
  };

  let info = put(obj(existing.info), "name", request.name);
  info = put(info, "type", key);
  info = put(info, "seq", seq);

  const before = requestSection(existing);
  const query = filled(request.params).map((p) => ({
    name: p.key,
    value: p.value,
    type: "query",
    ...rowExtras(p),
  }));
  // A WebSocket's handshake is always a GET with no body, and the schema has
  // no place for its params: the URL says them, the comment keeps the rest.
  let http: Doc = socket
    ? { ...obj(existing.websocket), url: request.url }
    : { ...before, method: request.method, url: request.url };
  const headers = filled(request.headers).map(headerToDoc);
  http = put(http, "headers", headers.length ? headers : undefined);
  if (socket) {
    if (query.some((p) => "disabled" in p || "description" in p))
      meta.params = query;
  } else {
    const pathParams = list(before.params).filter((p) => p.type === "path");
    const params = [...query, ...pathParams];
    http = put(http, "params", params.length ? params : undefined);
  }
  http = putAuth(http, request.auth);
  if (socket) {
    http = putMessage(http, request.message);
  } else if (graphql) {
    const q = request.body.graphql;
    http.body = {
      query: q?.query ?? "",
      ...opt("variables", q?.variables),
    };
    if (q?.operationName) meta.operationName = q.operationName;
  } else {
    const { doc, files } = bodyToDoc(request.body);
    // A query left over from GraphQL mode isn't an HTTP body.
    if (existing.graphql) delete http.body;
    http = put(http, "body", doc);
    if (files && Object.keys(files).length) meta.files = files;
  }

  let runtime = obj(existing.runtime);
  const variables = filled(request.variables ?? []).map(variableToDoc);
  runtime = put(runtime, "variables", variables.length ? variables : undefined);
  runtime = putScripts(runtime, request.scripts);
  const assertions = (request.assertions ?? []).map(assertionToDoc);
  runtime = put(
    runtime,
    "assertions",
    assertions.length ? assertions : undefined,
  );

  let settings = obj(existing.settings);
  // Only replace values Echoyard reads; "inherit" and the like stay.
  if (typeof settings.followRedirects === "boolean")
    delete settings.followRedirects;
  if (typeof settings.timeout === "number" && settings.timeout > 0)
    delete settings.timeout;
  settings = {
    ...settings,
    ...(request.followRedirects === undefined
      ? {}
      : { followRedirects: request.followRedirects }),
    ...(request.timeoutMs ? { timeout: request.timeoutMs } : {}),
  };

  let doc: Doc = { ...existing, info };
  delete doc.http;
  delete doc.graphql;
  delete doc.websocket;
  doc = { info, [key]: http, ...doc };
  doc = section(doc, "runtime", runtime);
  doc = section(doc, "settings", settings);
  return { meta, doc };
}

export function requestFromContent(
  id: string,
  { meta, doc }: FileContent,
  fallbackName: string,
): RequestDraft {
  const http = requestSection(doc);
  const socket = isObj(doc.websocket) && !doc.http && !doc.graphql;
  const method = str(
    (!socket && http.method) || "GET",
  ).toUpperCase() as HttpMethod;
  if (!HTTP_METHODS.includes(method))
    throw new Error(`Echoyard can't send the method ${method}.`);
  const info = obj(doc.info);
  const runtime = obj(doc.runtime);
  const settings = obj(doc.settings);

  let url = str(http.url);
  const rows = list(socket ? meta.params : http.params)
    .filter((p) => p.type !== "path")
    .map((p, i) => rowFrom(p, `${id}:p:${i}`));
  // The URL has the last word on what is sent, as in the request builder.
  const hasQuery = splitUrl(url).query !== "";
  if (!hasQuery && rows.some((r) => r.enabled)) url = urlWithParams(url, rows);
  const fromUrl = paramsFromUrl(url, rows);
  const agrees =
    JSON.stringify(
      rows.filter((r) => r.enabled).map((r) => [r.key, r.value]),
    ) ===
    JSON.stringify(
      fromUrl.filter((r) => r.enabled).map((r) => [r.key, r.value]),
    );
  const params = agrees
    ? rows
    : fromUrl.map((r, i) => ({ ...r, id: `${id}:p:${i}` }));

  let body: BodyConfig;
  if (isObj(doc.graphql)) {
    const q = obj(http.body);
    body = {
      mode: "graphql",
      raw: "",
      rawLanguage: "json",
      formData: [],
      urlencoded: [],
      graphql: {
        query: str(q.query),
        variables: str(q.variables),
        operationName: str(meta.operationName),
      },
    };
  } else body = bodyFrom(socket ? undefined : http.body, meta, id);

  const message = socket ? str(obj(http.message).data) : "";

  const variables = variablesFrom(runtime.variables, id);
  const assertions = assertionsFrom(runtime.assertions, id);
  return {
    id: `${id}:r`,
    name: str(info.name) || fallbackName,
    method,
    ...(socket ? { kind: "websocket" as const } : {}),
    ...(message ? { message } : {}),
    url,
    params,
    headers: list(http.headers).map((h, i) => rowFrom(h, `${id}:h:${i}`)),
    auth: authFrom(http.auth) ?? { type: "none" },
    body,
    ...(typeof settings.followRedirects === "boolean"
      ? { followRedirects: settings.followRedirects }
      : {}),
    ...(typeof settings.timeout === "number" && settings.timeout > 0
      ? { timeoutMs: settings.timeout }
      : {}),
    ...(meta.sendCookies === false ? { sendCookies: false } : {}),
    ...(meta.skipTlsVerify === true ? { skipTlsVerify: true } : {}),
    ...(assertions.length ? { assertions } : {}),
    ...(variables.length ? { variables } : {}),
    ...scriptsFrom(runtime.scripts),
    savedId: id,
  };
}

// Collections and folders.

/** A folder's own settings; its children are files of their own. */
export type FolderSettings = Pick<
  CollectionFolder,
  "name" | "auth" | "variables" | "scripts"
>;

export function folderToContent(
  id: string,
  folder: FolderSettings,
  kind: "collection" | "folder",
  seq: number | undefined,
  existing: Doc = {},
): FileContent {
  const meta: Meta = {
    id,
    ...(folder.auth?.type === "none" ? { authNone: true } : {}),
  };
  let info = put(obj(existing.info), "name", folder.name);
  if (kind === "folder") {
    info = put(info, "type", "folder");
    info = put(info, "seq", seq);
  } else if (seq !== undefined) meta.seq = seq;

  let request = putAuth(obj(existing.request), folder.auth);
  const variables = filled(folder.variables ?? []).map(variableToDoc);
  request = put(request, "variables", variables.length ? variables : undefined);

  request = putScripts(request, folder.scripts);

  let doc: Doc =
    kind === "collection"
      ? {
          opencollection: existing.opencollection ?? OPENCOLLECTION_VERSION,
          ...existing,
          info,
        }
      : { ...existing, info };
  doc = section(doc, "request", request);
  return { meta, doc };
}

export function folderFromContent(
  id: string,
  { meta, doc }: FileContent,
  fallbackName: string,
): FolderSettings {
  const request = obj(doc.request);
  const auth: AuthConfig | undefined =
    meta.authNone === true ? { type: "none" } : authFrom(request.auth);
  const variables = variablesFrom(request.variables, id);
  return {
    name: str(obj(doc.info).name) || fallbackName,
    ...(auth ? { auth } : {}),
    ...(variables.length ? { variables } : {}),
    ...scriptsFrom(request.scripts),
  };
}

// Environments.

export function environmentToContent(
  env: Environment,
  seq: number | undefined,
  existing: Doc = {},
): FileContent {
  const meta: Meta = {
    id: env.id,
    ...(seq === undefined ? {} : { seq }),
    ...(env.mock ? { mock: env.mock } : {}),
  };
  const doc: Doc = {
    ...existing,
    name: env.name,
    variables: filled(env.variables).map(variableToDoc),
  };
  return { meta, doc };
}

export function environmentFromContent(
  id: string,
  { meta, doc }: FileContent,
  fallbackName: string,
): Environment {
  const mock = obj(meta.mock);
  return {
    id,
    name: str(doc.name) || fallbackName,
    variables: variablesFrom(doc.variables, id),
    ...(isObj(meta.mock)
      ? {
          mock: {
            serverId: typeof mock.serverId === "string" ? mock.serverId : null,
            passthrough: mock.passthrough === true,
          },
        }
      : {}),
  };
}
