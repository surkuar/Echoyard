import type { KeyValue } from "./types";
import { uid } from "./utils";
import { interpolate, type VariableMap } from "./variables";

/**
 * URL <-> params helpers. These work on the raw text the user typed (no
 * percent-decoding), so {{variables}} and partially typed URLs survive a round
 * trip unchanged. Encoding happens when the request is sent.
 */

export function splitUrl(url: string): {
  base: string;
  query: string;
  hash: string;
} {
  let rest = url;
  let hash = "";
  const h = rest.indexOf("#");
  if (h !== -1) {
    hash = rest.slice(h);
    rest = rest.slice(0, h);
  }
  const q = rest.indexOf("?");
  if (q === -1) return { base: rest, query: "", hash };
  return { base: rest.slice(0, q), query: rest.slice(q + 1), hash };
}

/**
 * The few characters that would change the query's structure if a Params row
 * held them as is: `&` starts a new param, `#` starts the fragment, and `=` in
 * a key ends it. Only these are escaped (#103); everything else stays as typed
 * so {{variables}} and hand-written encoding survive.
 */
const KEY_SPECIALS = /[&#=]/g;
const VALUE_SPECIALS = /[&#]/g;
const escapeKey = (k: string) => k.replace(KEY_SPECIALS, encodeURIComponent);
const escapeValue = (v: string) =>
  v.replace(VALUE_SPECIALS, encodeURIComponent);
const unescapeKey = (k: string) =>
  k.replace(/%(?:26|23|3d)/gi, decodeURIComponent);
const unescapeValue = (v: string) =>
  v.replace(/%(?:26|23)/gi, decodeURIComponent);

/** Split a raw query into its pairs, as written in the URL. */
export function parseQuery(query: string): { key: string; value: string }[] {
  if (!query) return [];
  return query.split("&").map((pair) => {
    const eq = pair.indexOf("=");
    return eq === -1
      ? { key: pair, value: "" }
      : { key: pair.slice(0, eq), value: pair.slice(eq + 1) };
  });
}

function serialize(params: KeyValue[]): string {
  return params
    .filter((p) => p.enabled && (p.key || p.value))
    .map((p) =>
      p.value === ""
        ? escapeKey(p.key)
        : `${escapeKey(p.key)}=${escapeValue(p.value)}`,
    )
    .join("&");
}

/** Rebuild the URL's query string from the enabled params. */
export function urlWithParams(url: string, params: KeyValue[]): string {
  const { base, hash } = splitUrl(url);
  const query = serialize(params);
  return `${base}${query ? `?${query}` : ""}${hash}`;
}

/**
 * Derive params from an edited URL. Enabled rows are replaced by what's in the
 * URL (reusing ids by position so React keys stay stable); disabled rows,
 * which never appear in the URL, are kept.
 */
export function paramsFromUrl(url: string, previous: KeyValue[]): KeyValue[] {
  // Rows show `&`, `#` and `=` as typed, though the URL holds them escaped.
  const parsed = parseQuery(splitUrl(url).query);
  const enabledPrev = previous.filter((p) => p.enabled);
  const fromUrl: KeyValue[] = parsed.map((p, i) => ({
    id: enabledPrev[i]?.id ?? uid(),
    key: unescapeKey(p.key),
    value: unescapeValue(p.value),
    enabled: true,
    description: enabledPrev[i]?.description,
  }));
  const disabled = previous.filter((p) => !p.enabled);
  return [...fromUrl, ...disabled];
}

const HAS_SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

// Match the whole authority, not names that merely start with a loopback host.
const LOOPBACK_HOST =
  /^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?#]|$)/i;

/**
 * A bare local loopback host defaults to HTTP; other bare hosts use HTTPS.
 * An unresolved leading {{variable}} may itself supply the scheme.
 */
export function withDefaultScheme(url: string): string {
  if (!url || url.startsWith("{{") || HAS_SCHEME.test(url)) return url;
  return `${LOOPBACK_HOST.test(url) ? "http" : "https"}://${url}`;
}

/** A {{variable}} at the very start of the URL, e.g. {{baseUrl}}. */
const LEADING_VARIABLE = /^\{\{\s*[\w.$-]+\s*\}\}/;

/** Escape what would end a path early if a variable's value contained it. */
const encodePathValue = (v: string) =>
  v.replace(/[?#\s]/g, (c) => encodeURIComponent(c));

/**
 * Resolve {{variables}} in a URL, encoding each substituted value for where it
 * appears. The text the user typed is never changed, only variable values:
 * - query keys and values: fully percent-encoded, so `&`, `=`, `#`, `+` and
 *   spaces in a value stay part of that value;
 * - path: `?`, `#` and whitespace are escaped so they can't end the path;
 * - a variable at the very start (usually {{baseUrl}}) and a query item with
 *   no `=` (which may hold several params) are inserted as is.
 * Variable names can't contain `?`, `#`, `&` or `=`, so splitting the raw text
 * on those first is safe.
 */
export function interpolateUrl(raw: string, vars: VariableMap): string {
  const { base, query, hash } = splitUrl(raw);
  const hasQuery = raw.slice(0, raw.length - hash.length).includes("?");

  const lead = base.match(LEADING_VARIABLE)?.[0] ?? "";
  const path =
    interpolate(lead, vars) +
    interpolate(base.slice(lead.length), vars, encodePathValue);

  const q = query
    .split("&")
    .map((pair) => {
      const eq = pair.indexOf("=");
      if (eq === -1) return interpolate(pair, vars);
      return `${interpolate(pair.slice(0, eq), vars, encodeURIComponent)}=${interpolate(pair.slice(eq + 1), vars, encodeURIComponent)}`;
    })
    .join("&");

  return `${path}${hasQuery ? `?${q}` : ""}${interpolate(hash, vars)}`;
}
