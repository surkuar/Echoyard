import type { NextRequest } from "next/server";
import { checkApiRequest } from "@/lib/requestGuard";

/** Refuse API calls from other hosts and other websites (see requestGuard). */
export function proxy(request: NextRequest) {
  const rejection = checkApiRequest({
    method: request.method,
    pathname: request.nextUrl.pathname,
    host: request.headers.get("host"),
    origin: request.headers.get("origin"),
    fetchSite: request.headers.get("sec-fetch-site"),
    contentType: request.headers.get("content-type"),
    allowedHosts: process.env.ECHOYARD_ALLOWED_HOSTS,
  });
  if (rejection)
    return Response.json(
      { ok: false, error: rejection.error, timeMs: 0 },
      { status: rejection.status },
    );
}

export const config = {
  matcher: "/api/:path*",
};
