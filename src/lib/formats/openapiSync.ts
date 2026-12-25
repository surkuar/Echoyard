import { flattenRequests } from "../tree";
import type {
  BodyConfig,
  CollectionFolder,
  CollectionNode,
  CollectionRequest,
  KeyValue,
  RequestDraft,
  SpecOperation,
  SpecSource,
} from "../types";
import { splitUrl, urlWithParams } from "../url";
import { hashText } from "../utils";
import {
  authKind,
  fieldPath,
  itemPath,
  type OpenApiImport,
  type OpenApiOptions,
  splitServer,
} from "./openapi";

/**
 * Keep a collection in sync with its OpenAPI spec (#144).
 *
 * Each imported request notes what the spec said about it (`request.spec`).
 * That is compared with a newer spec, so only what the spec itself added or
 * removed since is changed, and the user's own edits stay.
 */

export interface SyncChange {
  /** The request's id. */
  id: string;
  name: string;
  operation: string;
  /** What applying it does, one line each. */
  changes: string[];
  /** Differences left alone because the user's own edits are in the way. */
  notes: string[];
  /** The request with the changes made. */
  request: RequestDraft;
}

export interface SyncAddition {
  /** The new request's id. */
  id: string;
  name: string;
  operation: string;
  /** The folder (the operation's tag) it goes in. */
  folder?: string;
  /** The collection had it, or it was offered before; it isn't there now. */
  known: boolean;
  node: CollectionRequest;
}

export interface SyncRemoval {
  id: string;
  name: string;
  operation: string;
}

export interface SyncPlan {
  added: SyncAddition[];
  changed: SyncChange[];
  removed: SyncRemoval[];
  /** Requests that match, by id, with what the spec says about them now. */
  same: Map<string, SpecOperation>;
  /** The new spec as a collection. */
  fresh: CollectionFolder;
}

/** Which of a plan's items to apply, by request id. */
export type SyncChoice = ReadonlySet<string>;

const operationName = (s: Pick<SpecOperation, "method" | "path">) =>
  `${s.method} ${s.path}`;

/** The same for two paths that only name their parameters differently. */
const operationKey = (method: string, path: string) =>
  `${method} ${path.replace(/\{+[^{}]*\}+/g, "{}")}`;

/** What to note on a collection about the spec it came from. */
export function specSource(
  text: string,
  from: Pick<SpecSource, "url" | "file">,
  spec: CollectionFolder,
  options: OpenApiOptions = {},
): SpecSource {
  return {
    ...from,
    hash: hashText(text),
    operations: flattenRequests(spec.children).flatMap(({ node }) =>
      node.request.spec ? [operationName(node.request.spec)] : [],
    ),
    ...(options.schemaAssertions ? { schemaAssertions: true } : {}),
  };
}

// ---------- bodies ----------

/** What a body is edited as, for a media type. */
function editorFor(type: string): Pick<BodyConfig, "mode" | "rawLanguage"> {
  if (type === "multipart/form-data")
    return { mode: "form-data", rawLanguage: "json" };
  if (type === "application/x-www-form-urlencoded")
    return { mode: "urlencoded", rawLanguage: "json" };
  return {
    mode: "raw",
    rawLanguage: /json/.test(type) ? "json" : /xml/.test(type) ? "xml" : "text",
  };
}

const sameEditor = (
  a: Pick<BodyConfig, "mode" | "rawLanguage">,
  b: Pick<BodyConfig, "mode" | "rawLanguage">,
) => a.mode === b.mode && (a.mode !== "raw" || a.rawLanguage === b.rawLanguage);

/** Outside strings: a {{variable}} or a number. */
const TOKEN = /"(?:[^"\\]|\\.)*"|\{\{[^{}]*\}\}|-?\d[\d.eE+-]*/g;
const HELD = /"@@echoyard:(\d+)@@"/g;

/**
 * Edit a JSON text's value. Unquoted {{variables}} and numbers are held aside,
 * so they come back exactly as written. Returns undefined if it isn't JSON.
 */
function editJson(
  text: string,
  edit: (value: unknown) => boolean,
): string | undefined {
  const held: string[] = [];
  const quoted = text.replace(TOKEN, (token) =>
    token.startsWith('"') ? token : `"@@echoyard:${held.push(token) - 1}@@"`,
  );
  let value: unknown;
  try {
    value = JSON.parse(quoted);
  } catch {
    return undefined;
  }
  if (!edit(value)) return text;
  const indent = text.includes("\n")
    ? (/\n([ \t]+)\S/.exec(text)?.[1] ?? "  ")
    : "";
  return JSON.stringify(value, null, indent).replace(
    HELD,
    (_, i: string) => held[Number(i)],
  );
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** /items/[]/name -> items[].name */
const fieldLabel = (path: string) =>
  path
    .slice(1)
    .replace(/\/\[\]/g, "[]")
    .replace(/\//g, ".")
    .replace(/~1/g, "/")
    .replace(/~0/g, "~");

/**
 * Add the fields of `next` that the spec didn't have before, and remove the
 * ones it no longer has. Without `before` nothing is known to be removed.
 */
function mergeFields(
  value: unknown,
  next: unknown,
  before: ReadonlySet<string> | undefined,
  found: { added: Set<string>; removed: Set<string> },
  path = "",
): void {
  if (Array.isArray(value)) {
    if (Array.isArray(next) && next.length)
      for (const item of value)
        mergeFields(item, next[0], before, found, itemPath(path));
    return;
  }
  if (!isObj(value) || !isObj(next)) return;
  for (const [key, v] of Object.entries(next)) {
    const here = fieldPath(path, key);
    if (Object.hasOwn(value, key))
      mergeFields(value[key], v, before, found, here);
    else if (!before?.has(here)) {
      value[key] = structuredClone(v);
      found.added.add(here);
    }
  }
  for (const key of Object.keys(value)) {
    const here = fieldPath(path, key);
    if (Object.hasOwn(next, key) || !before?.has(here)) continue;
    delete value[key];
    found.removed.add(here);
  }
}

// ---------- one request ----------

const sameName = (a: string, b: string, header: boolean) =>
  header ? a.toLowerCase() === b.toLowerCase() : a === b;

/** Rows with the names the spec added or removed since `before`. */
function mergeRows(
  rows: KeyValue[],
  fresh: KeyValue[],
  names: string[],
  before: string[] | undefined,
  what: string,
  changes: string[],
  header = false,
): KeyValue[] {
  const has = (list: string[], name: string) =>
    list.some((n) => sameName(n, name, header));
  let out = rows;
  for (const name of new Set(names)) {
    if (before && has(before, name)) continue;
    const row = fresh.find((r) => r.key === name);
    if (!row || out.some((r) => sameName(r.key, name, header))) continue;
    out = [...out, row];
    changes.push(
      `Add ${what} ${name}${row.enabled ? "" : " (optional, turned off)"}`,
    );
  }
  for (const name of new Set(before)) {
    if (has(names, name)) continue;
    const kept = out.filter((r) => !sameName(r.key, name, header));
    if (kept.length === out.length) continue;
    out = kept;
    changes.push(`Remove ${what} ${name}`);
  }
  return out;
}

/**
 * The URL with the spec's new path, keeping what the user put in place of
 * parameters that are still there. Undefined when the path isn't the spec's.
 */
function moveUrl(url: string, from: string, to: string): string | undefined {
  const { base } = splitUrl(url);
  const old = from.split("/").slice(1);
  const parts = base.split("/");
  const head = parts.slice(0, -old.length);
  const tail = parts.slice(-old.length);
  if (!head.length || tail.length !== old.length) return undefined;
  const values = new Map<string, string>();
  for (const [i, step] of old.entries()) {
    if (/\{[^{}]+\}/.test(step)) values.set(step, tail[i]);
    else if (step !== tail[i]) return undefined;
  }
  const next = to
    .split("/")
    .slice(1)
    .map((s) => values.get(s) ?? s.replace(/\{([^{}]+)\}/g, "{{$1}}"));
  return [...head, ...next].join("/") + url.slice(base.length);
}

const describeAuth = (kind: string) => {
  const [type, where, ...name] = kind.split(":");
  return type === "apikey"
    ? `API key (${where} ${name.join(":")})`
    : ({ none: "none", basic: "Basic", bearer: "Bearer", digest: "Digest" }[
        type
      ] ?? type);
};

function mergeBody(
  request: RequestDraft,
  fresh: RequestDraft,
  json: unknown,
  changes: string[],
  notes: string[],
): RequestDraft {
  const linked = !!request.spec;
  const was = request.spec?.body;
  const now = fresh.spec?.body;
  let body = request.body;
  const isContentType = (h: KeyValue) => /^content-type$/i.test(h.key);

  const withType = (r: RequestDraft): RequestDraft => {
    if (was?.type === now?.type && linked) return r;
    const row = r.headers.find(isContentType);
    const wanted = fresh.headers.find(isContentType);
    if (row ? row.value !== was?.type : !wanted) return r;
    if (row && wanted?.value === row.value) return r;
    changes.push(
      wanted
        ? `Set header Content-Type to ${wanted.value}`
        : "Remove header Content-Type",
    );
    const others = r.headers.filter((h) => h !== row);
    return { ...r, headers: wanted ? [wanted, ...others] : others };
  };

  if (!now) {
    if (!was || !sameEditor(body, editorFor(was.type))) return request;
    changes.push("Remove the body");
    return withType({ ...request, body: { ...body, mode: "none" } });
  }

  const editor = editorFor(now.type);
  const before =
    was && sameEditor(editorFor(was.type), editor) ? was.fields : undefined;
  if (sameEditor(body, editor)) {
    if (body.mode === "form-data")
      body = {
        ...body,
        formData: mergeRows(
          body.formData,
          fresh.body.formData,
          now.fields,
          before,
          "form field",
          changes,
        ),
      };
    else if (body.mode === "urlencoded")
      body = {
        ...body,
        urlencoded: mergeRows(
          body.urlencoded,
          fresh.body.urlencoded,
          now.fields,
          before,
          "form field",
          changes,
        ),
      };
    else if (editor.rawLanguage === "json" && json !== undefined) {
      const changed =
        !before ||
        before.length !== now.fields.length ||
        before.some((f, i) => f !== now.fields[i]);
      if (!body.raw.trim()) {
        // Left empty by the user, unless the spec had nothing to fill in.
        if (!before?.length && fresh.body.raw) {
          body = { ...body, raw: fresh.body.raw };
          changes.push("Add an example body");
        }
      } else if (changed) {
        const found = { added: new Set<string>(), removed: new Set<string>() };
        const known = before && new Set(before);
        const raw = editJson(body.raw, (value) => {
          mergeFields(value, json, known, found);
          return found.added.size + found.removed.size > 0;
        });
        if (raw === undefined)
          notes.push(
            "The body's fields may have changed, but your body isn't valid JSON, so it is left as it is.",
          );
        else body = { ...body, raw };
        for (const f of found.added)
          changes.push(`Add body field ${fieldLabel(f)}`);
        for (const f of found.removed)
          changes.push(`Remove body field ${fieldLabel(f)}`);
      }
    }
    return withType({ ...request, body });
  }

  const newType = !linked || !was || !sameEditor(editorFor(was.type), editor);
  if (!newType) return withType(request);
  const untouched =
    body.mode === "none" || (was && sameEditor(body, editorFor(was.type)));
  if (!untouched) {
    notes.push(
      `The spec's body is ${now.type}; yours is another type, so it is left as it is.`,
    );
    return request;
  }
  changes.push(
    was
      ? `Replace the body: ${was.type} is now ${now.type}`
      : `Add a body (${now.type})`,
  );
  return withType({
    ...request,
    body: {
      ...body,
      mode: fresh.body.mode,
      rawLanguage: fresh.body.rawLanguage,
      ...(editor.mode === "raw" ? { raw: fresh.body.raw } : {}),
      ...(editor.mode === "form-data" ? { formData: fresh.body.formData } : {}),
      ...(editor.mode === "urlencoded"
        ? { urlencoded: fresh.body.urlencoded }
        : {}),
    },
  });
}

/** `request` with what the spec changed about it since it was last synced. */
function mergeRequest(
  request: RequestDraft,
  fresh: RequestDraft,
  json: unknown,
): Pick<SyncChange, "changes" | "notes" | "request"> {
  const now = fresh.spec!;
  const was = request.spec;
  const changes: string[] = [];
  const notes: string[] = [];
  let out = request;

  if (was && was.method !== now.method && out.method !== now.method) {
    if (out.method === was.method) {
      out = { ...out, method: now.method };
      changes.push(`Change the method from ${was.method} to ${now.method}`);
    } else
      notes.push(
        `The method is now ${now.method}; you changed yours, so it is kept.`,
      );
  }
  if (was && was.path !== now.path) {
    const url = moveUrl(out.url, was.path, now.path);
    if (url === undefined)
      notes.push(
        `The path is now ${now.path}; you changed the URL, so it is kept.`,
      );
    else {
      out = { ...out, url };
      changes.push(`Change the path from ${was.path} to ${now.path}`);
    }
  }

  const params = mergeRows(
    out.params,
    fresh.params,
    now.query,
    was?.query,
    "query param",
    changes,
  );
  if (params !== out.params)
    out = { ...out, params, url: urlWithParams(out.url, params) };
  out = {
    ...out,
    headers: mergeRows(
      out.headers,
      fresh.headers,
      now.headers,
      was?.headers,
      "header",
      changes,
      true,
    ),
  };

  const mine = authKind(out.auth);
  if (was ? was.auth !== now.auth && mine !== now.auth : mine === "none") {
    const wasType = was?.auth.split(":")[0] ?? "none";
    if (out.auth.type !== wasType)
      notes.push(
        `Auth in the spec is now ${describeAuth(now.auth)}; you changed yours, so it is kept.`,
      );
    else if (now.auth !== "none" || was) {
      const auth =
        out.auth.type === "apikey" && fresh.auth.type === "apikey"
          ? { ...fresh.auth, value: out.auth.value }
          : fresh.auth;
      out = { ...out, auth };
      changes.push(
        `Change auth from ${describeAuth(mine)} to ${describeAuth(now.auth)}`,
      );
    }
  }

  out = mergeBody(out, fresh, json, changes, notes);

  if (was && was.schema !== now.schema) {
    const next = fresh.assertions?.[0];
    const list = out.assertions ?? [];
    const old = list.find(
      (a) =>
        a.operator === "matchesSchema" && hashText(a.expected) === was.schema,
    );
    if (old && next) {
      out = {
        ...out,
        assertions: list.map((a) =>
          a === old ? { ...a, expected: next.expected } : a,
        ),
      };
      changes.push("Update the response schema assertion");
    } else if (old) {
      out = { ...out, assertions: list.filter((a) => a !== old) };
      changes.push("Remove the response schema assertion");
    } else if (next && !was.schema) {
      out = { ...out, assertions: [...list, next] };
      changes.push("Add a response schema assertion");
    }
  }

  return { changes, notes, request: { ...out, spec: now } };
}

// ---------- the collection ----------

/** Compare a collection with a newer version of its spec. */
export function planSync(
  collection: CollectionFolder,
  spec: Pick<OpenApiImport, "collection" | "bodies">,
): SyncPlan {
  const operations = flattenRequests(spec.collection.children).map(
    ({ node, path }) => ({ node, folder: path[0], spec: node.request.spec! }),
  );
  const byKey = new Map(
    operations.map((o) => [operationKey(o.spec.method, o.spec.path), o]),
  );
  const byId = new Map<string, (typeof operations)[number] | undefined>();
  for (const o of operations) {
    const id = o.spec.operationId;
    // Ids have to be unique; one that isn't tells nothing.
    if (id) byId.set(id, byId.has(id) ? undefined : o);
  }

  const plan: SyncPlan = {
    added: [],
    changed: [],
    removed: [],
    same: new Map(),
    fresh: spec.collection,
  };
  const matched = new Set<string>();
  for (const { node } of flattenRequests(collection.children)) {
    const { request } = node;
    if (request.kind) continue;
    const was = request.spec;
    const { method, path } = was ?? {
      method: request.method,
      path: splitServer(request.url).path,
    };
    const found =
      (was?.operationId ? byId.get(was.operationId) : undefined) ??
      byKey.get(operationKey(method, path));
    const about = { id: node.id, name: request.name };
    if (!found) {
      // A request the spec never had is the user's own.
      if (was) plan.removed.push({ ...about, operation: operationName(was) });
      continue;
    }
    matched.add(found.node.id);
    const merged = mergeRequest(
      request,
      found.node.request,
      spec.bodies.get(found.node.id),
    );
    if (merged.changes.length || merged.notes.length)
      plan.changed.push({
        ...about,
        operation: operationName(found.spec),
        ...merged,
      });
    else plan.same.set(node.id, found.spec);
  }

  const known = new Set(collection.source?.operations);
  for (const { node, folder, spec: op } of operations) {
    if (matched.has(node.id)) continue;
    plan.added.push({
      id: node.id,
      name: node.request.name,
      operation: operationName(op),
      folder,
      known: known.has(operationName(op)),
      node,
    });
  }
  return plan;
}

/**
 * What is applied unless chosen otherwise: everything new and changed.
 * Removed operations are kept, and ones left out before stay out.
 */
export const defaultChoice = (plan: SyncPlan): Set<string> =>
  new Set([
    ...plan.added.filter((a) => !a.known).map((a) => a.id),
    ...plan.changed.map((c) => c.id),
  ]);

/** The collection with the chosen parts of a plan applied. */
export function applySync(
  collection: CollectionFolder,
  plan: SyncPlan,
  chosen: SyncChoice,
  source: SpecSource,
): CollectionFolder {
  const requests = new Map(
    plan.changed.filter((c) => chosen.has(c.id)).map((c) => [c.id, c.request]),
  );
  const gone = new Set(
    plan.removed.filter((r) => chosen.has(r.id)).map((r) => r.id),
  );
  const update = (nodes: CollectionNode[]): CollectionNode[] =>
    nodes
      .filter((n) => !gone.has(n.id))
      .map((n) => {
        if (n.type === "folder") return { ...n, children: update(n.children) };
        const spec = plan.same.get(n.id);
        const request =
          requests.get(n.id) ?? (spec ? { ...n.request, spec } : n.request);
        return { ...n, request };
      });

  const children = update(collection.children);
  for (const { id, folder, node } of plan.added) {
    if (!chosen.has(id)) continue;
    if (!folder) {
      children.push(node);
      continue;
    }
    const at = children.findIndex(
      (c) => c.type === "folder" && c.name === folder,
    );
    const into = children[at];
    if (into?.type === "folder")
      children[at] = { ...into, children: [...into.children, node] };
    else {
      const tag = plan.fresh.children.find(
        (c) => c.type === "folder" && c.name === folder,
      ) as CollectionFolder;
      children.push({ ...tag, children: [node] });
    }
  }
  return { ...collection, children, source };
}

/**
 * The variables from the spec (new path parameters, credentials) that the
 * chosen requests use and `known` doesn't have.
 */
export function missingVariables(
  plan: SyncPlan,
  chosen: SyncChoice,
  variables: KeyValue[],
  known: (name: string) => boolean,
): string[] {
  const used = JSON.stringify([
    ...plan.added.filter((a) => chosen.has(a.id)).map((a) => a.node.request),
    ...plan.changed.filter((c) => chosen.has(c.id)).map((c) => c.request),
  ]);
  return variables
    .map((v) => v.key)
    .filter((name) => !known(name) && used.includes(`{{${name}}}`));
}
