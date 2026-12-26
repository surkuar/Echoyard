import type { ProxyResponse, ResponseCookie } from "./types";
import { uid } from "./utils";

/**
 * A cookie kept between requests (#25), like a browser's cookie jar but
 * simplified from RFC 6265: Domain, Path, Expires/Max-Age and Secure are
 * honoured; SameSite and public-suffix rules are not.
 */
export interface StoredCookie {
  id: string;
  name: string;
  value: string;
  /** Lower case, without a leading dot. */
  domain: string;
  /** True when the cookie had no Domain: it goes back to that host only. */
  hostOnly: boolean;
  path: string;
  /** When it expires (ms since 1970), or undefined for a session cookie. */
  expires?: number;
  secure: boolean;
  httpOnly: boolean;
  sameSite?: string;
}

const isIp = (host: string) => /^[\d.]+$/.test(host) || host.includes(":");

/** True when `host` is `domain` or one of its subdomains. */
export function domainMatches(host: string, domain: string): boolean {
  host = host.toLowerCase();
  domain = domain.toLowerCase();
  return host === domain || (!isIp(host) && host.endsWith(`.${domain}`));
}

/** RFC 6265 path matching: "/api" matches "/api", "/api/" and "/api/x". */
export function pathMatches(requestPath: string, cookiePath: string): boolean {
  if (requestPath === cookiePath) return true;
  if (!requestPath.startsWith(cookiePath)) return false;
  return cookiePath.endsWith("/") || requestPath[cookiePath.length] === "/";
}

/** The default Path: the request path up to its last "/". */
function defaultPath(url: URL): string {
  const p = url.pathname;
  if (!p.startsWith("/") || p.lastIndexOf("/") === 0) return "/";
  return p.slice(0, p.lastIndexOf("/"));
}

/** Hosts that count as secure for Secure cookies, as in browsers. */
const isLocal = (host: string) =>
  host === "localhost" ||
  host.endsWith(".localhost") ||
  host === "127.0.0.1" ||
  host === "[::1]";

const isExpired = (c: StoredCookie, now: number) =>
  c.expires !== undefined && c.expires <= now;

/**
 * Turn a cookie a response at `url` set into one for the jar, or null when
 * the jar must not keep it (its Domain doesn't cover the host).
 */
export function toStoredCookie(
  cookie: ResponseCookie,
  url: URL,
): StoredCookie | null {
  const host = url.hostname.toLowerCase();
  const attr = cookie.domain?.trim().replace(/^\./, "").toLowerCase();
  if (attr && !domainMatches(host, attr)) return null;
  // A bare top-level name like "com" would apply to every site.
  if (attr && !attr.includes(".") && attr !== host) return null;
  const parsed = cookie.expires ? Date.parse(cookie.expires) : NaN;
  return {
    id: uid(),
    name: cookie.name,
    value: cookie.value,
    domain: attr || host,
    hostOnly: !attr,
    path: cookie.path?.startsWith("/") ? cookie.path : defaultPath(url),
    ...(Number.isNaN(parsed) ? {} : { expires: parsed }),
    secure: cookie.secure,
    httpOnly: cookie.httpOnly,
    ...(cookie.sameSite ? { sameSite: cookie.sameSite } : {}),
  };
}

const sameCookie = (a: StoredCookie, b: StoredCookie) =>
  a.name === b.name && a.domain === b.domain && a.path === b.path;

/**
 * The jar after a response's cookies: a cookie replaces the one with the
 * same name, domain and path; one that has expired deletes it.
 */
export function storeCookies(
  jar: StoredCookie[],
  cookies: { cookie: ResponseCookie; url: URL }[],
  now = Date.now(),
): StoredCookie[] {
  let next = jar.filter((c) => !isExpired(c, now));
  for (const { cookie, url } of cookies) {
    const stored = toStoredCookie(cookie, url);
    if (!stored) continue;
    const old = next.find((c) => sameCookie(c, stored));
    next = next.filter((c) => !sameCookie(c, stored));
    if (!isExpired(stored, now))
      next.push(old ? { ...stored, id: old.id } : stored);
  }
  return next;
}

/** The cookies from the jar that a request to `url` should send. */
export function cookiesFor(
  jar: StoredCookie[],
  url: URL,
  now = Date.now(),
): StoredCookie[] {
  const host = url.hostname.toLowerCase();
  const secure = url.protocol === "https:" || isLocal(host);
  return jar
    .filter(
      (c) =>
        !isExpired(c, now) &&
        (c.hostOnly ? host === c.domain : domainMatches(host, c.domain)) &&
        pathMatches(url.pathname || "/", c.path) &&
        (!c.secure || secure),
    )
    .sort((a, b) => b.path.length - a.path.length);
}

/** The Cookie header for `url`, or "" when the jar has nothing for it. */
export function cookieHeader(
  jar: StoredCookie[],
  url: URL,
  now = Date.now(),
): string {
  return cookiesFor(jar, url, now)
    .map((c) => `${c.name}=${c.value}`)
    .join("; ");
}

/**
 * The cookies a response set, each with the URL that set it: redirects'
 * cookies came from their own URL, the final ones from `finalUrl`.
 */
export function responseCookieSources(
  response: ProxyResponse,
  finalUrl: string,
): { cookie: ResponseCookie; url: URL }[] {
  const out: { cookie: ResponseCookie; url: URL }[] = [];
  const add = (cookies: ResponseCookie[], href: string) => {
    let url: URL;
    try {
      url = new URL(href);
    } catch {
      return;
    }
    for (const cookie of cookies) out.push({ cookie, url });
  };
  const challenge = response.challengeCookies ?? [];
  for (const { cookie, url } of challenge) add([cookie], url);
  const hops = response.redirects ?? [];
  for (const hop of hops) add(hop.cookies, hop.url);
  // The final response's own cookies follow both challenge and redirect cookies.
  const own = response.cookies.slice(
    challenge.length + hops.reduce((n, h) => n + h.cookies.length, 0),
  );
  add(own, finalUrl);
  return out;
}

/** A cookie made by hand in the Manage cookies dialog. */
export function newCookie(
  domain: string,
  name: string,
  value: string,
  path = "/",
): StoredCookie {
  return {
    id: uid(),
    name,
    value,
    domain: domain.trim().replace(/^\./, "").toLowerCase(),
    hostOnly: false,
    path: path.startsWith("/") ? path : "/",
    secure: false,
    httpOnly: false,
  };
}

/**
 * Add the jar's cookies for the request's URL as a Cookie header, unless
 * the request sets its own Cookie header.
 */
export function withJarCookies<
  T extends { url: string; headers: [string, string][] },
>(request: T, jar: StoredCookie[], now = Date.now()): T {
  if (request.headers.some(([k]) => k.toLowerCase() === "cookie"))
    return request;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return request;
  }
  const header = cookieHeader(jar, url, now);
  return header
    ? { ...request, headers: [...request.headers, ["Cookie", header]] }
    : request;
}
