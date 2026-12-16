import { execute } from "@/lib/execute";
import type { ProxyError, ProxyRequest } from "@/lib/types";

/**
 * CORS proxy. The browser POSTs a ProxyRequest describing the real request;
 * it is performed server-side (so browser CORS rules don't apply) and the
 * response comes back as JSON.
 *
 * Note: this is meant for local use. Exposed publicly, it would let anyone
 * make requests from your server (SSRF), so add auth or an allowlist before
 * deploying it.
 */
export async function POST(request: Request) {
  let input: ProxyRequest;
  try {
    input = (await request.json()) as ProxyRequest;
  } catch {
    const error: ProxyError = {
      ok: false,
      error: "Proxy expected a JSON body.",
      timeMs: 0,
    };
    return Response.json(error, { status: 400 });
  }
  const { status, result, live } = await execute(input, request.signal);
  if (live)
    return new Response(live, {
      headers: {
        "Content-Type": "application/x-ndjson",
        // Compressing would hold events back.
        "Cache-Control": "no-cache, no-transform",
      },
    });
  return Response.json(result, { status });
}
