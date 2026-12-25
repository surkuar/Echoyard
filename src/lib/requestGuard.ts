/**
 * Keeps Echoyard's API for the person running it.
 *
 * The proxy and the mock-server API make requests and write files on the
 * user's machine, so other websites the user visits must not be able to call
 * them. Two checks cover that:
 *
 * - Host: only loopback names (plus ECHOYARD_ALLOWED_HOSTS) are served. This
 *   stops DNS rebinding, where an attacker's domain is pointed at 127.0.0.1.
 * - Origin: the proxy, /api/ws, /api/grpc, /api/mocks, /api/settings,
 *   /api/workspace and /api/git only answer pages from Echoyard's own origin. Mock servers themselves stay
 *   callable from any origin.
 *
 * The proxy, Git actions and saving settings or the workspace also require a JSON
 * Content-Type, which a plain cross-site form or "simple" fetch can't send without a CORS preflight.
 */

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export interface GuardInput {
  method: string;
  pathname: string;
  /** The Host header. */
  host: string | null;
  origin: string | null;
  /** The Sec-Fetch-Site header. */
  fetchSite: string | null;
  contentType: string | null;
  /** Comma-separated extra host names, from ECHOYARD_ALLOWED_HOSTS. */
  allowedHosts?: string;
}

export interface GuardRejection {
  status: number;
  error: string;
}

/** "Localhost:3000" -> "localhost", "[::1]:3000" -> "[::1]". */
export function hostname(host: string): string {
  const h = host.trim().toLowerCase();
  if (h.startsWith("[")) {
    const end = h.indexOf("]");
    return end === -1 ? h : h.slice(0, end + 1);
  }
  const colon = h.indexOf(":");
  return colon === -1 ? h : h.slice(0, colon);
}

export function isAllowedHost(host: string | null, extra = ""): boolean {
  if (!host) return false;
  const name = hostname(host);
  if (LOOPBACK_HOSTS.has(name)) return true;
  return extra
    .split(",")
    .map((h) => hostname(h))
    .filter(Boolean)
    .includes(name);
}

/** Routes that only Echoyard's own pages may call. */
function isControlRoute(pathname: string): boolean {
  return (
    pathname === "/api/proxy" ||
    pathname === "/api/mocks" ||
    pathname === "/api/settings" ||
    pathname === "/api/ws" ||
    pathname.startsWith("/api/ws/") ||
    pathname === "/api/grpc" ||
    pathname.startsWith("/api/grpc/") ||
    pathname === "/api/workspace" ||
    pathname.startsWith("/api/workspace/") ||
    pathname === "/api/git" ||
    pathname.startsWith("/api/git/") ||
    pathname.startsWith("/api/mocks/")
  );
}

function sameOrigin(origin: string, host: string): boolean {
  try {
    return new URL(origin).host.toLowerCase() === host.trim().toLowerCase();
  } catch {
    return false;
  }
}

/** Why a request to /api/... must be refused, or null to let it through. */
export function checkApiRequest(input: GuardInput): GuardRejection | null {
  const { host } = input;
  if (!isAllowedHost(host, input.allowedHosts)) {
    return {
      status: 403,
      error: `Echoyard only answers requests for localhost, not "${host ?? ""}". Add the host name to ECHOYARD_ALLOWED_HOSTS to allow it.`,
    };
  }
  if (!isControlRoute(input.pathname)) return null;

  const crossSite =
    input.fetchSite === "cross-site" || input.fetchSite === "same-site";
  if (crossSite || (input.origin && !sameOrigin(input.origin, host!))) {
    return {
      status: 403,
      error: "Only Echoyard's own pages may call this endpoint.",
    };
  }

  const method = input.method.toUpperCase();
  if (
    ((input.pathname === "/api/proxy" && method === "POST") ||
      (/^\/api\/(ws|grpc|git)(\/|$)/.test(input.pathname) &&
        method === "POST") ||
      ((input.pathname === "/api/settings" ||
        input.pathname === "/api/workspace") &&
        method === "PUT")) &&
    !(input.contentType ?? "").toLowerCase().startsWith("application/json")
  ) {
    return {
      status: 415,
      error: "This endpoint expects Content-Type: application/json.",
    };
  }
  return null;
}
