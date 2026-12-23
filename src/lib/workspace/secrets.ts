import type {
  AuthConfig,
  CollectionFolder,
  CollectionNode,
  Environment,
  KeyValue,
} from "../types";

/**
 * What the workspace files leave out (#51), and how the values the browser
 * still has are put back after reading them.
 *
 * Secret variables, auth credentials and credential headers are written
 * empty, unless they only refer to a {{variable}}. URLs, query params and
 * bodies are written as typed.
 */

const CREDENTIAL_HEADER =
  /^(authorization|proxy-authorization|cookie)$|api[-_]?key|token|secret|password/i;

export const isCredentialHeader = (name: string): boolean =>
  CREDENTIAL_HEADER.test(name.trim());

/** A credential as written to a file: only references to variables stay. */
export const keptInFiles = (value: string): string =>
  value.includes("{{") ? value : "";

function restoreRows(
  rows: KeyValue[],
  previous: KeyValue[] | undefined,
  hidden: (row: KeyValue) => boolean,
): KeyValue[] {
  if (!previous?.length) return rows;
  const seen = new Map<string, number>();
  return rows.map((row) => {
    if (!hidden(row)) return row;
    // Rows that share a name are matched in order.
    const n = seen.get(row.key) ?? 0;
    seen.set(row.key, n + 1);
    if (row.value !== "") return row;
    const old = previous.filter((p) => p.key === row.key && hidden(p))[n];
    return old ? { ...row, value: old.value } : row;
  });
}

const restoreVariables = (rows: KeyValue[], previous?: KeyValue[]) =>
  restoreRows(rows, previous, (r) => !!r.secret);

const restoreHeaders = (rows: KeyValue[], previous?: KeyValue[]) =>
  restoreRows(rows, previous, (r) => isCredentialHeader(r.key));

const AUTH_SECRETS = {
  bearer: ["token"],
  basic: ["password"],
  digest: ["password"],
  apikey: ["value"],
  awsv4: ["secretKey", "sessionToken"],
  oauth2: ["clientSecret", "password"],
  oauth1: ["consumerSecret", "tokenSecret"],
  ntlm: ["password"],
} as const;

function restoreAuth(auth: AuthConfig, previous?: AuthConfig): AuthConfig {
  if (!previous || previous.type !== auth.type) return auth;
  if (auth.type === "none" || auth.type === "inherit") return auth;
  // These are sent to the token URL on their own, so they don't follow a file
  // that now names another one.
  if (
    auth.type === "oauth2" &&
    previous.type === "oauth2" &&
    auth.tokenUrl !== previous.tokenUrl
  )
    return auth;
  const next = { ...auth } as Record<string, string>;
  const old = previous as unknown as Record<string, string>;
  for (const field of AUTH_SECRETS[auth.type])
    if (!next[field]) next[field] = old[field];
  return next as unknown as AuthConfig;
}

function index(nodes: CollectionNode[], into: Map<string, CollectionNode>) {
  for (const n of nodes) {
    into.set(n.id, n);
    if (n.type === "folder") index(n.children, into);
  }
  return into;
}

/**
 * `loaded` with the secrets that `previous` (what the browser had) holds for
 * the same items. A request also keeps its draft id, so open tabs still match.
 */
export function restoreCollections(
  loaded: CollectionFolder[],
  previous: CollectionFolder[],
): CollectionFolder[] {
  const old = index(previous, new Map());
  const restore = (node: CollectionNode): CollectionNode => {
    const before = old.get(node.id);
    if (node.type === "folder") {
      const was = before?.type === "folder" ? before : undefined;
      return {
        ...node,
        ...(node.auth ? { auth: restoreAuth(node.auth, was?.auth) } : {}),
        ...(node.variables
          ? { variables: restoreVariables(node.variables, was?.variables) }
          : {}),
        children: node.children.map(restore),
      };
    }
    if (before?.type !== "request") return node;
    const was = before.request;
    const request = node.request;
    return {
      ...node,
      request: {
        ...request,
        id: was.id,
        auth: restoreAuth(request.auth, was.auth),
        headers: restoreHeaders(request.headers, was.headers),
        ...(request.variables
          ? { variables: restoreVariables(request.variables, was.variables) }
          : {}),
      },
    };
  };
  return loaded.map((c) => restore(c) as CollectionFolder);
}

export function restoreEnvironments(
  loaded: Environment[],
  previous: Environment[],
): Environment[] {
  return loaded.map((env) => ({
    ...env,
    variables: restoreVariables(
      env.variables,
      previous.find((p) => p.id === env.id)?.variables,
    ),
  }));
}
