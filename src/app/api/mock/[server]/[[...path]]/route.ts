import {
  defaultContentType,
  findRoute,
  MAX_MOCK_DELAY_MS,
  MOCK_SECURITY_HEADERS,
  renderTemplate,
  routeLabel,
} from "@/lib/mock";
import { getMockServerBySlug } from "@/lib/mockStore";

/**
 * API virtualization: answers any request under /api/mock/<server>/... with
 * the matching route of that mock server. Callable from Echoyard (through
 * /api/proxy) or from any other HTTP client.
 */

type Ctx = RouteContext<"/api/mock/[server]/[[...path]]">;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Expose-Headers": "*",
};

// Statuses whose responses must not have a body.
const NO_BODY = new Set([204, 205, 304]);

async function handle(request: Request, ctx: Ctx): Promise<Response> {
  const { server: slug, path: parts = [] } = await ctx.params;
  const method = request.method.toUpperCase();

  const server = await getMockServerBySlug(slug);
  if (!server)
    return Response.json(
      { error: `No mock server is called "${slug}".` },
      {
        status: 404,
        headers: { ...CORS, "X-Echoyard-Mock": "unknown-server" },
      },
    );

  const encodedPath = `/${parts.map(encodeURIComponent).join("/")}`;
  const displayPath = `/${parts.join("/")}`;
  const match = findRoute(server.routes, method, encodedPath);
  if (!match) {
    if (method === "OPTIONS") {
      // Answer CORS preflights for routes that exist under other methods.
      return new Response(null, {
        status: 204,
        headers: {
          ...CORS,
          "Access-Control-Allow-Methods":
            "GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS",
          "Access-Control-Allow-Headers":
            request.headers.get("access-control-request-headers") ?? "*",
        },
      });
    }
    return Response.json(
      {
        error: `No mock route matches ${method} ${displayPath} on "${server.name}".`,
        routes: server.routes
          .filter((r) => r.enabled)
          .map((r) => `${r.method} ${r.path}`),
      },
      { status: 404, headers: { ...CORS, "X-Echoyard-Mock": "unmatched" } },
    );
  }

  const { route, params } = match;
  const body =
    method === "GET" || method === "HEAD" ? "" : await request.text();
  const url = new URL(request.url);
  const tctx = {
    method,
    path: displayPath,
    params,
    query: url.searchParams,
    headers: request.headers,
    body,
  };

  const headers = new Headers(CORS);
  headers.set("X-Echoyard-Mock", encodeURIComponent(routeLabel(route)));
  for (const h of route.headers) {
    if (!h.enabled || !h.key.trim()) continue;
    try {
      headers.append(h.key.trim(), renderTemplate(h.value, tctx));
    } catch {
      // Skip a header with an invalid name or value.
    }
  }
  if (!headers.has("content-type"))
    headers.set("Content-Type", defaultContentType(route.bodyLanguage));
  // Mocks are served from Echoyard's own origin. Sandbox them so an HTML mock
  // (or one that echoes request values) can't run script with access to
  // Echoyard's storage. These are set last so a route can't override them.
  for (const [k, v] of Object.entries(MOCK_SECURITY_HEADERS)) headers.set(k, v);

  if (route.delayMs > 0)
    await new Promise((r) =>
      setTimeout(r, Math.min(route.delayMs, MAX_MOCK_DELAY_MS)),
    );

  const text =
    method === "HEAD" || NO_BODY.has(route.status)
      ? null
      : renderTemplate(route.body, tctx);
  return new Response(text, { status: route.status, headers });
}

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const PATCH = handle;
export const DELETE = handle;
export const HEAD = handle;
export const OPTIONS = handle;
