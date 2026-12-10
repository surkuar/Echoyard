import type { KeyValue } from "./types";
import { uid } from "./utils";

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
      p.value === "" && !p.key.includes("=") ? p.key : `${p.key}=${p.value}`,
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
  const parsed = parseQuery(splitUrl(url).query);
  const enabledPrev = previous.filter((p) => p.enabled);
  const fromUrl: KeyValue[] = parsed.map((p, i) => ({
    id: enabledPrev[i]?.id ?? uid(),
    key: p.key,
    value: p.value,
    enabled: true,
    description: enabledPrev[i]?.description,
  }));
  const disabled = previous.filter((p) => !p.enabled);
  return [...fromUrl, ...disabled];
}
