import type { ResponseCookie } from "./types";

/** Parse a single Set-Cookie header value into a structured cookie. */
export function parseSetCookie(header: string): ResponseCookie | null {
  const parts = header.split(";").map((p) => p.trim());
  const first = parts.shift();
  if (!first) return null;
  const eq = first.indexOf("=");
  if (eq <= 0) return null;

  const cookie: ResponseCookie = {
    name: first.slice(0, eq).trim(),
    value: first.slice(eq + 1).trim(),
    httpOnly: false,
    secure: false,
  };

  let hasMaxAge = false;
  for (const attr of parts) {
    const i = attr.indexOf("=");
    const k = (i === -1 ? attr : attr.slice(0, i)).trim().toLowerCase();
    const v = i === -1 ? "" : attr.slice(i + 1).trim();
    switch (k) {
      case "domain":
        cookie.domain = v;
        break;
      case "path":
        cookie.path = v;
        break;
      case "expires":
        if (!hasMaxAge) cookie.expires = v;
        break;
      case "max-age": {
        if (/^-?\d+$/.test(v)) {
          const secs = Number(v);
          hasMaxAge = true;
          cookie.expires = (
            secs <= 0 ? new Date(0) : new Date(Date.now() + secs * 1000)
          ).toUTCString();
        }
        break;
      }
      case "httponly":
        cookie.httpOnly = true;
        break;
      case "secure":
        cookie.secure = true;
        break;
      case "samesite":
        cookie.sameSite = v;
        break;
    }
  }
  return cookie;
}

/** A cookie set by a response, with the host that set it. */
export interface JarCookie {
  cookie: ResponseCookie;
  host: string;
}

/**
 * The Cookie header value to send to `url`, from cookies set earlier in a
 * redirect chain. Later cookies with the same name win. Simplified matching:
 * domain (or the exact host that set it), path prefix and Secure.
 */
export function cookieHeaderFor(url: URL, jar: JarCookie[]): string {
  const host = url.hostname.toLowerCase();
  const pairs = new Map<string, string>();
  for (const { cookie, host: setBy } of jar) {
    const domain = cookie.domain?.replace(/^\./, "").toLowerCase();
    const domainOk = domain
      ? host === domain || host.endsWith(`.${domain}`)
      : host === setBy.toLowerCase();
    const pathOk = !cookie.path || url.pathname.startsWith(cookie.path);
    const secureOk = !cookie.secure || url.protocol === "https:";
    if (domainOk && pathOk && secureOk) {
      pairs.delete(cookie.name);
      pairs.set(cookie.name, cookie.value);
    }
  }
  return [...pairs].map(([k, v]) => `${k}=${v}`).join("; ");
}

/**
 * The request's Cookie header plus cookies set during redirects. A cookie
 * set again by a redirect replaces the request's one of the same name, so
 * a fresh session id isn't sent after a stale one.
 */
export function mergeCookies(user: string | null, fromJar: string): string {
  const set = new Set(
    fromJar ? fromJar.split("; ").map((p) => p.split("=")[0]) : [],
  );
  const kept = (user ?? "")
    .split(";")
    .map((p) => p.trim())
    .filter((p) => p && !set.has(p.split("=")[0].trim()));
  return [...kept, ...(fromJar ? [fromJar] : [])].join("; ");
}
