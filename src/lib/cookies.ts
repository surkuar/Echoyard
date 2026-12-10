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
        cookie.expires = v;
        break;
      case "max-age": {
        const secs = Number(v);
        if (!Number.isNaN(secs)) {
          cookie.expires = new Date(Date.now() + secs * 1000).toUTCString();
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
