import type {
  AuthConfig,
  BodyConfig,
  CollectionFolder,
  CollectionNode,
  HttpMethod,
  KeyValue,
  RawLanguage,
} from "../types";
import { HTTP_METHODS } from "../types";
import { parseGraphqlJson } from "../graphql";
import { paramsFromUrl, urlWithParams } from "../url";
import { newRequest, uid } from "../utils";

/**
 * Import Insomnia exports: the v4 JSON export (`_type: export`) and the v5
 * YAML collection (`type: collection.insomnia.rest/5.0`).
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

/** True for Insomnia v4 exports and v5 collections. */
export function isInsomnia(json: unknown): boolean {
  if (!isObj(json)) return false;
  if (json._type === "export" || "__export_format" in json) return true;
  return typeof json.type === "string" && json.type.includes("insomnia");
}

export interface InsomniaImport {
  collections: CollectionFolder[];
  environments: { name: string; variables: KeyValue[] }[];
  warnings: string[];
}

interface Context {
  warn: (m: string) => void;
  /** Template tags ({% ... %}) found. */
  tags: { count: number };
}

/**
 * Convert Insomnia templates: {{ _.name }} and {{ name }} become {{name}}.
 * Template tags like {% response ... %} can't be converted and are counted.
 */
function template(value: unknown, ctx: Context): string {
  const s = str(value);
  if (!s.includes("{")) return s;
  if (/\{%[\s\S]*?%\}/.test(s)) ctx.tags.count++;
  return s.replace(
    /\{\{\s*(?:_\.)?([\w$-]+(?:\.[\w$-]+)*)\s*\}\}/g,
    (_m, name: string) => `{{${name}}}`,
  );
}

interface InsomniaPair {
  name?: string;
  value?: unknown;
  disabled?: boolean;
  type?: string;
  fileName?: string;
  description?: string;
}

function pairs(list: unknown, ctx: Context): KeyValue[] {
  return (Array.isArray(list) ? (list as InsomniaPair[]) : [])
    .filter((p) => isObj(p) && (p.name || p.value))
    .map((p) => ({
      id: uid(),
      key: template(p.name, ctx),
      value: template(p.value, ctx),
      enabled: !p.disabled,
      ...(p.description ? { description: str(p.description) } : {}),
    }));
}

function importAuth(auth: unknown, ctx: Context, name: string): AuthConfig {
  if (!isObj(auth) || !auth.type || auth.type === "none" || auth.disabled)
    return { type: "none" };
  const t = (v: unknown) => template(v, ctx);
  switch (auth.type) {
    case "bearer": {
      const prefix = str(auth.prefix);
      if (prefix && prefix.toLowerCase() !== "bearer")
        ctx.warn(
          `"${name}": the token prefix "${prefix}" was changed to Bearer.`,
        );
      return { type: "bearer", token: t(auth.token) };
    }
    case "basic":
      return {
        type: "basic",
        username: t(auth.username),
        password: t(auth.password),
      };
    case "digest":
      return {
        type: "digest",
        username: t(auth.username),
        password: t(auth.password),
      };
    case "ntlm":
      return {
        type: "ntlm",
        username: t(auth.username),
        password: t(auth.password),
        domain: "",
        workstation: "",
      };
    case "oauth1": {
      const method = t(auth.signatureMethod).toUpperCase();
      return {
        type: "oauth1",
        consumerKey: t(auth.consumerKey),
        consumerSecret: t(auth.consumerSecret),
        token: t(auth.tokenKey),
        tokenSecret: t(auth.tokenSecret),
        signatureMethod:
          method === "HMAC-SHA256" || method === "PLAINTEXT"
            ? method
            : "HMAC-SHA1",
        callback: t(auth.callback),
        verifier: t(auth.verifier),
        realm: t(auth.realm),
        addTo: "header",
      };
    }
    // Insomnia's name for AWS Signature v4.
    case "iam":
      return {
        type: "awsv4",
        accessKey: t(auth.accessKeyId),
        secretKey: t(auth.secretAccessKey),
        sessionToken: t(auth.sessionToken),
        region: t(auth.region),
        service: t(auth.service),
      };
    case "apikey":
      return {
        type: "apikey",
        key: t(auth.key),
        value: t(auth.value),
        addTo: auth.addTo === "queryParams" ? "query" : "header",
      };
    default:
      ctx.warn(
        `"${name}": auth type "${str(auth.type)}" isn't supported, so it was set to No Auth.`,
      );
      return { type: "none" };
  }
}

function importBody(body: unknown, ctx: Context, name: string): BodyConfig {
  const out: BodyConfig = {
    mode: "none",
    raw: "",
    rawLanguage: "json",
    formData: [],
    urlencoded: [],
  };
  if (!isObj(body)) return out;
  const mime = str(body.mimeType);
  const params = Array.isArray(body.params)
    ? (body.params as InsomniaPair[])
    : [];
  if (mime === "multipart/form-data") {
    const files = params.filter((p) => p?.type === "file");
    if (files.length)
      ctx.warn(`"${name}": ${files.length} file field(s) were left out.`);
    out.mode = "form-data";
    out.formData = pairs(
      params.filter((p) => p?.type !== "file"),
      ctx,
    );
    return out;
  }
  if (mime === "application/x-www-form-urlencoded") {
    out.mode = "urlencoded";
    out.urlencoded = pairs(params, ctx);
    return out;
  }
  if (mime === "application/graphql") {
    const graphql = parseGraphqlJson(template(str(body.text), ctx));
    if (graphql) return { ...out, mode: "graphql", graphql };
    ctx.warn(`"${name}": the GraphQL body was imported as raw JSON.`);
  }
  if (mime === "application/octet-stream" || body.fileName) {
    ctx.warn(`"${name}": the file body was left out.`);
    return out;
  }
  const text = str(body.text);
  if (!text) return out;
  const rawLanguage: RawLanguage = /json|graphql/.test(mime)
    ? "json"
    : /xml|html/.test(mime)
      ? "xml"
      : "text";
  return { ...out, mode: "raw", raw: template(text, ctx), rawLanguage };
}

interface RequestLike {
  name?: string;
  method?: string;
  url?: string;
  headers?: unknown;
  parameters?: unknown;
  body?: unknown;
  authentication?: unknown;
  description?: unknown;
  meta?: unknown;
  protoMethodName?: unknown;
  metadata?: unknown;
}

/** v4 keeps a description on the item, v5 under its `meta`. */
function docsOf(item: Obj): { docs?: string } {
  const text = str(
    item.description || (isObj(item.meta) ? item.meta.description : ""),
  );
  return text ? { docs: text } : {};
}

function importRequest(r: RequestLike, ctx: Context): CollectionNode {
  const name = str(r.name) || "Untitled request";
  let method = str(r.method || "GET").toUpperCase();
  if (!HTTP_METHODS.includes(method as HttpMethod)) {
    ctx.warn(
      `"${name}": method ${method} isn't supported, so it was changed to GET.`,
    );
    method = "GET";
  }
  const headers = pairs(r.headers, ctx);
  const body = importBody(r.body, ctx, name);
  // The proxy sets multipart boundaries itself.
  const finalHeaders =
    body.mode === "form-data"
      ? headers.filter((h) => h.key.toLowerCase() !== "content-type")
      : headers;
  // Insomnia keeps query parameters apart from the URL; Echoyard puts the
  // enabled ones in the URL and keeps disabled ones as rows.
  const parameters = pairs(r.parameters, ctx);
  const url = urlWithParams(template(r.url, ctx), [
    ...paramsFromUrl(template(r.url, ctx), []),
    ...parameters,
  ]);
  const id = uid();
  return {
    id,
    type: "request",
    request: {
      ...newRequest({
        name,
        method: method as HttpMethod,
        url,
        params: paramsFromUrl(
          url,
          parameters.filter((p) => !p.enabled),
        ),
        headers: finalHeaders,
        auth: importAuth(r.authentication, ctx, name),
        body,
      }),
      ...docsOf(r as Obj),
      savedId: id,
    },
  };
}

/** An Insomnia gRPC request (#98). Its .proto file isn't in a usable place. */
function importGrpc(r: RequestLike, ctx: Context): CollectionNode {
  const full = str(r.protoMethodName).replace(/^\//, "");
  const slash = full.lastIndexOf("/");
  const body = isObj(r.body) ? r.body : {};
  const message = template(body.text, ctx);
  const id = uid();
  ctx.warn(
    "gRPC requests ask the server for its methods (reflection). If yours doesn't support that, set the path of the .proto file, and press Load methods to check each request's method type.",
  );
  return {
    id,
    type: "request",
    request: {
      ...newRequest({
        name: str(r.name) || "Untitled request",
        kind: "grpc",
        method: "POST",
        url: template(r.url, ctx),
        headers: pairs(r.metadata, ctx),
        grpc: {
          protoFile: "",
          service: slash > 0 ? full.slice(0, slash) : "",
          method: full.slice(slash + 1),
          methodType: "unary",
        },
        ...(message ? { message } : {}),
      }),
      ...docsOf(r as Obj),
      savedId: id,
    },
  };
}

/** Flatten nested environment data: { api: { url } } -> api.url. */
function flatten(data: unknown, ctx: Context, prefix = ""): KeyValue[] {
  if (!isObj(data)) return [];
  const out: KeyValue[] = [];
  for (const [k, v] of Object.entries(data)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (isObj(v)) out.push(...flatten(v, ctx, key));
    else out.push({ id: uid(), key, value: template(v, ctx), enabled: true });
  }
  return out;
}

/** Base variables, with the sub-environment's replacing ones of the same name. */
function merge(base: KeyValue[], sub: KeyValue[]): KeyValue[] {
  const keys = new Set(sub.map((v) => v.key));
  return [
    ...base.filter((v) => !keys.has(v.key)).map((v) => ({ ...v, id: uid() })),
    ...sub,
  ];
}

function environmentsFrom(
  workspace: string,
  base: unknown,
  subs: { name: unknown; data: unknown }[],
  ctx: Context,
): InsomniaImport["environments"] {
  const baseVars = flatten(base, ctx);
  if (!subs.length)
    return baseVars.length ? [{ name: workspace, variables: baseVars }] : [];
  return subs.map((s) => ({
    name: str(s.name) || workspace,
    variables: merge(baseVars, flatten(s.data, ctx)),
  }));
}

const sortKey = (r: Obj) =>
  typeof r.metaSortKey === "number" ? r.metaSortKey : 0;

function fromV4(data: Obj, ctx: Context): InsomniaImport {
  const format = Number(data.__export_format);
  if (format && format < 4)
    throw new Error(
      `Insomnia export format ${format} isn't supported. Export again from a recent Insomnia (format 4).`,
    );
  const resources = (
    Array.isArray(data.resources) ? data.resources : []
  ).filter(isObj);
  const children = new Map<string, Obj[]>();
  for (const r of resources) {
    const parent = str(r.parentId);
    if (!children.has(parent)) children.set(parent, []);
    children.get(parent)!.push(r);
  }
  for (const list of children.values())
    list.sort((a, b) => sortKey(a) - sortKey(b));

  let other = 0;
  let folderEnvs = 0;
  const build = (parentId: string): CollectionNode[] =>
    (children.get(parentId) ?? []).flatMap((r): CollectionNode[] => {
      if (r._type === "request_group") {
        if (isObj(r.environment) && Object.keys(r.environment).length)
          folderEnvs++;
        return [
          {
            id: uid(),
            type: "folder",
            name: str(r.name) || "Folder",
            ...docsOf(r),
            children: build(str(r._id)),
          },
        ];
      }
      if (r._type === "request" || r._type === "graphql_request")
        return [importRequest(r as RequestLike, ctx)];
      if (r._type === "grpc_request")
        return [importGrpc(r as RequestLike, ctx)];
      if (r._type === "websocket_request") other++;
      return [];
    });

  const workspaces = resources.filter((r) => r._type === "workspace");
  const collections: CollectionFolder[] = [];
  const environments: InsomniaImport["environments"] = [];
  const roots = workspaces.length
    ? workspaces
    : // Exports of a single folder have no workspace; use the top resources.
      [{ _id: "__root", name: "Insomnia import" }];
  for (const ws of roots) {
    const id = str(ws._id);
    const nodes = build(ws._id === "__root" ? "" : id);
    const isDesign = ws.scope === "design";
    if (nodes.length || !isDesign)
      collections.push({
        id: uid(),
        type: "folder",
        name: str(ws.name) || "Insomnia import",
        ...docsOf(ws),
        children: nodes,
      });
    const base = resources.find(
      (r) => r._type === "environment" && str(r.parentId) === id,
    );
    if (base) {
      const subs = resources
        .filter(
          (r) => r._type === "environment" && str(r.parentId) === str(base._id),
        )
        .sort((a, b) => sortKey(a) - sortKey(b))
        .map((s) => ({ name: s.name, data: s.data }));
      environments.push(
        ...environmentsFrom(str(ws.name) || "Insomnia", base.data, subs, ctx),
      );
    }
  }
  if (other)
    ctx.warn(
      `${other} WebSocket request(s) were skipped, because they aren't supported.`,
    );
  if (folderEnvs)
    ctx.warn(
      `${folderEnvs} folder environment(s) were left out; only workspace environments are imported.`,
    );
  if (resources.some((r) => r._type === "api_spec"))
    ctx.warn(
      "The design document (API spec) was left out. Import it on its own as an OpenAPI file.",
    );
  return { collections, environments, warnings: [] };
}

function fromV5(data: Obj, ctx: Context): InsomniaImport {
  const type = str(data.type);
  if (!type.startsWith("collection.insomnia.rest/5"))
    throw new Error(
      `This Insomnia file (${type}) isn't a collection. Echoyard imports Insomnia collections (v4 JSON exports and v5 YAML).`,
    );
  let other = 0;
  const build = (list: unknown): CollectionNode[] =>
    (Array.isArray(list) ? list : [])
      .filter(isObj)
      .flatMap((item): CollectionNode[] => {
        if (Array.isArray(item.children))
          return [
            {
              id: uid(),
              type: "folder",
              name: str(item.name) || "Folder",
              ...docsOf(item),
              children: build(item.children),
            },
          ];
        const meta = isObj(item.meta) ? item.meta : {};
        if ("protoMethodName" in item || str(meta.id).startsWith("greq_"))
          return [importGrpc(item as RequestLike, ctx)];
        if (typeof item.url === "string")
          return [importRequest(item as RequestLike, ctx)];
        other++;
        return [];
      });
  const name = str(data.name) || "Insomnia import";
  const children = build(data.collection);
  if (other)
    ctx.warn(`${other} item(s) that aren't HTTP requests were skipped.`);
  const env = isObj(data.environments) ? data.environments : undefined;
  const subs = Array.isArray(env?.subEnvironments)
    ? env.subEnvironments
        .filter(isObj)
        .map((s) => ({ name: s.name, data: s.data }))
    : [];
  return {
    collections: [
      { id: uid(), type: "folder", name, ...docsOf(data), children },
    ],
    environments: env ? environmentsFrom(name, env.data, subs, ctx) : [],
    warnings: [],
  };
}

/** Parse an Insomnia export. Throws with a readable message if it can't. */
export function fromInsomnia(json: unknown): InsomniaImport {
  if (!isInsomnia(json)) throw new Error("This isn't an Insomnia export.");
  const warnings: string[] = [];
  const ctx: Context = {
    warn: (m) => {
      if (!warnings.includes(m)) warnings.push(m);
    },
    tags: { count: 0 },
  };
  const data = json as Obj;
  const result =
    data._type === "export" || "__export_format" in data
      ? fromV4(data, ctx)
      : fromV5(data, ctx);
  if (ctx.tags.count)
    ctx.warn(
      `${ctx.tags.count} value(s) use Insomnia template tags ({% ... %}), which were kept as text. Replace them with values or {{variables}}.`,
    );
  return { ...result, warnings };
}
