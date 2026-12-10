import {
  HTTP_METHODS,
  type EnvironmentMock,
  type HttpMethod,
  type KeyValue,
  type MockRoute,
  type MockServer,
  type RawLanguage,
} from "./types";
import { uid } from "./utils";

/** Where mock servers are served, relative to the app's origin. */
export const MOCK_BASE_PATH = "/api/mock";
export const MAX_MOCK_DELAY_MS = 30_000;

/**
 * Always sent with a mock route's response. Mocks share Echoyard's origin, so
 * the sandbox keeps an HTML mock's scripts away from Echoyard's storage.
 */
export const MOCK_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  "Content-Security-Policy": "sandbox",
  "X-Content-Type-Options": "nosniff",
};

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,62}$/;

export function newMockRoute(partial: Partial<MockRoute> = {}): MockRoute {
  return {
    id: uid(),
    name: "",
    enabled: true,
    method: "GET",
    path: "/",
    status: 200,
    headers: [],
    body: "",
    bodyLanguage: "json",
    delayMs: 0,
    ...partial,
  };
}

/** Turn a name into a URL-safe slug, e.g. "Pet Store v2" -> "pet-store-v2". */
export function slugify(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63)
    .replace(/-+$/, "");
  return slug || "mock";
}

/** A slug based on `name` that none of `taken` uses ("api", "api-2", ...). */
export function uniqueSlug(name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = slugify(name);
  if (!used.has(base)) return base;
  for (let n = 2; ; n++) {
    const candidate = `${base.slice(0, 60)}-${n}`;
    if (!used.has(candidate)) return candidate;
  }
}

/** Ensure a leading slash, drop a trailing one and collapse repeats. */
export function normalizePath(path: string): string {
  // Split rather than use a regex, so long runs of "/" stay linear.
  return `/${path.trim().split("/").filter(Boolean).join("/")}`;
}

function segments(path: string): string[] {
  return normalizePath(path).split("/").filter(Boolean);
}

/**
 * Match a request path against a route pattern. `:name` captures one segment;
 * a final `*` captures the rest (zero or more segments, as `params["*"]`).
 * Returns the captured params, or null when it doesn't match.
 */
export function matchPath(
  pattern: string,
  path: string,
): Record<string, string> | null {
  const want = segments(pattern);
  const got = segments(path);
  const params: Record<string, string> = {};
  for (let i = 0; i < want.length; i++) {
    const w = want[i];
    if (w === "*" && i === want.length - 1) {
      params["*"] = got.slice(i).map(safeDecode).join("/");
      return params;
    }
    const g = got[i];
    if (g === undefined) return null;
    if (w.startsWith(":") && w.length > 1) params[w.slice(1)] = safeDecode(g);
    else if (w !== g) return null;
  }
  return got.length === want.length ? params : null;
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * How specific a route is, for ordering matches: literal segments beat
 * `:params`, which beat `*`; a named method beats ANY.
 */
function specificity(route: MockRoute): number[] {
  const score = segments(route.path).map((s) =>
    s === "*" ? 1 : s.startsWith(":") ? 2 : 3,
  );
  return [...score, route.method === "ANY" ? 0 : 1];
}

function compareSpecificity(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (b[i] ?? 0) - (a[i] ?? 0);
    if (d !== 0) return d;
  }
  return 0;
}

export interface RouteMatch {
  route: MockRoute;
  params: Record<string, string>;
}

/**
 * The enabled route that answers `method path`, or null. The most specific
 * pattern wins; ties go to the route listed first. HEAD falls back to GET.
 */
export function findRoute(
  routes: MockRoute[],
  method: string,
  path: string,
): RouteMatch | null {
  const m = method.toUpperCase();
  const candidates: (RouteMatch & { order: number })[] = [];
  routes.forEach((route, order) => {
    if (!route.enabled) return;
    const methodOk =
      route.method === "ANY" ||
      route.method === m ||
      (m === "HEAD" && route.method === "GET");
    if (!methodOk) return;
    const params = matchPath(route.path, path);
    if (params) candidates.push({ route, params, order });
  });
  candidates.sort(
    (a, b) =>
      compareSpecificity(specificity(a.route), specificity(b.route)) ||
      // An exact HEAD route beats a GET route answering HEAD.
      Number(b.route.method === m) - Number(a.route.method === m) ||
      a.order - b.order,
  );
  const best = candidates[0];
  return best ? { route: best.route, params: best.params } : null;
}

export interface TemplateContext {
  method: string;
  path: string;
  params: Record<string, string>;
  query: URLSearchParams;
  headers: Headers;
  body: string;
}

function lookup(value: unknown, path: string[]): unknown {
  let cur = value;
  for (const key of path) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[key];
  }
  return cur;
}

/**
 * Fill `{{...}}` placeholders in a mock's body or header values:
 * `{{params.id}}`, `{{query.page}}`, `{{headers.x-api-key}}`, `{{body}}`,
 * `{{body.user.name}}`, `{{method}}`, `{{path}}`, `{{$uuid}}`,
 * `{{$timestamp}}`, `{{$isoDate}}` and `{{$randomInt}}`.
 * Unknown placeholders are left as they are.
 */
export function renderTemplate(text: string, ctx: TemplateContext): string {
  let parsedBody: unknown;
  let parsed = false;
  const json = () => {
    if (!parsed) {
      parsed = true;
      try {
        parsedBody = JSON.parse(ctx.body);
      } catch {
        parsedBody = undefined;
      }
    }
    return parsedBody;
  };

  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (whole, expr: string) => {
    const [head, ...rest] = expr.split(".");
    const key = rest.join(".");
    let out: unknown;
    switch (head) {
      case "$uuid":
        out = uid();
        break;
      case "$timestamp":
        out = Math.floor(Date.now() / 1000);
        break;
      case "$isoDate":
        out = new Date().toISOString();
        break;
      case "$randomInt":
        out = Math.floor(Math.random() * 1000);
        break;
      case "method":
        out = ctx.method;
        break;
      case "path":
        out = ctx.path;
        break;
      case "params":
        out = key ? ctx.params[key] : undefined;
        break;
      case "query":
        out = key ? (ctx.query.get(key) ?? undefined) : undefined;
        break;
      case "headers":
        out = key ? (ctx.headers.get(key) ?? undefined) : undefined;
        break;
      case "body":
        out = key ? lookup(json(), rest) : ctx.body;
        break;
    }
    if (out === undefined) return whole;
    return typeof out === "object" ? JSON.stringify(out) : String(out);
  });
}

export function defaultContentType(language: RawLanguage): string {
  if (language === "json") return "application/json; charset=utf-8";
  if (language === "xml") return "application/xml; charset=utf-8";
  return "text/plain; charset=utf-8";
}

export interface MockPlan {
  /** Where to send the request. */
  url: string;
  /** Set when the request goes to the mock server. */
  mock?: { server: string; route?: string };
}

/**
 * Decide whether a resolved request goes to the real URL or to the active
 * environment's mock server, and rewrite the URL if so.
 */
export function planMockRequest(options: {
  url: string;
  method: HttpMethod;
  settings: EnvironmentMock | undefined;
  servers: MockServer[];
  origin: string;
}): MockPlan {
  const { url, method, settings, servers, origin } = options;
  const server = settings?.serverId
    ? servers.find((s) => s.id === settings.serverId)
    : undefined;
  if (!server) return { url };

  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return { url };
  }
  const match = findRoute(server.routes, method, target.pathname);
  if (!match && settings?.passthrough) return { url };

  const path = target.pathname === "/" ? "" : target.pathname;
  return {
    url: `${origin}${MOCK_BASE_PATH}/${server.slug}${path}${target.search}`,
    mock: {
      server: server.name,
      route: match ? routeLabel(match.route) : undefined,
    },
  };
}

export function routeLabel(route: MockRoute): string {
  return route.name.trim() || `${route.method} ${route.path}`;
}

/** The address a mock server is served at, for showing and copying. */
export function mockServerUrl(origin: string, slug: string): string {
  return `${origin}${MOCK_BASE_PATH}/${slug}`;
}

// ---------- validation of mock servers sent to the API ----------

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function validateHeaders(v: unknown): KeyValue[] {
  if (!Array.isArray(v)) return [];
  return v.filter(isObject).map((h) => ({
    id: str(h.id) || uid(),
    key: str(h.key),
    value: str(h.value),
    enabled: h.enabled !== false,
  }));
}

function validateRoute(v: unknown, index: number): MockRoute {
  if (!isObject(v)) throw new Error(`Route ${index + 1} is not an object.`);
  const method = str(v.method, "GET").toUpperCase();
  if (method !== "ANY" && !HTTP_METHODS.includes(method as HttpMethod))
    throw new Error(`Route ${index + 1} has an unsupported method: ${method}`);
  const status = Number(v.status ?? 200);
  if (!Number.isInteger(status) || status < 200 || status > 599)
    throw new Error(
      `Route ${index + 1} needs a status code from 200 to 599 (got ${String(v.status)}).`,
    );
  const delay = Number(v.delayMs ?? 0);
  const language = str(v.bodyLanguage, "json");
  return {
    id: str(v.id) || uid(),
    name: str(v.name),
    enabled: v.enabled !== false,
    method: method as MockRoute["method"],
    path: normalizePath(str(v.path, "/")),
    status,
    headers: validateHeaders(v.headers),
    body: str(v.body),
    bodyLanguage: (["json", "xml", "text"].includes(language)
      ? language
      : "text") as RawLanguage,
    delayMs: Number.isFinite(delay)
      ? Math.min(Math.max(Math.round(delay), 0), MAX_MOCK_DELAY_MS)
      : 0,
  };
}

/** Check and normalise a mock server from untrusted JSON. Throws on errors. */
export function validateMockServer(v: unknown): MockServer {
  if (!isObject(v)) throw new Error("Expected a mock server object.");
  const id = str(v.id);
  if (!id) throw new Error("The mock server needs an id.");
  const slug = str(v.slug);
  if (!SLUG_RE.test(slug))
    throw new Error(
      "The mock server's URL name may use only lowercase letters, digits and dashes.",
    );
  if (!Array.isArray(v.routes)) throw new Error("Expected a routes list.");
  return {
    id,
    name: str(v.name) || slug,
    slug,
    routes: v.routes.map(validateRoute),
  };
}
