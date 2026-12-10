/** Helpers for the response JSON tree viewer. Root path is "$". */

/**
 * A JSON number that a JS number can't hold exactly (e.g. a 64-bit ID such as
 * 12345678901234567891) or that was written differently (1.0, 1e3). Keeps
 * the text as sent.
 */
export class LosslessNumber {
  constructor(readonly source: string) {}
  toString(): string {
    return this.source;
  }
}

export type Json =
  | null
  | boolean
  | number
  | LosslessNumber
  | string
  | Json[]
  | { [key: string]: Json };

export const isContainer = (v: Json): v is Json[] | { [key: string]: Json } =>
  v !== null && typeof v === "object" && !(v instanceof LosslessNumber);

type Reviver = (
  key: string,
  value: unknown,
  context?: { source?: string },
) => unknown;

/**
 * JSON.parse, but numbers whose text doesn't survive the round trip through a
 * JS number come back as LosslessNumber. Uses the reviver's source text
 * (JSON.parse source text access); where a browser lacks it, numbers are
 * parsed as usual. Throws on invalid JSON like JSON.parse.
 */
export function parseJson(text: string): Json {
  const reviver: Reviver = (_key, value, context) =>
    typeof value === "number" &&
    context?.source !== undefined &&
    String(value) !== context.source
      ? new LosslessNumber(context.source)
      : value;
  return JSON.parse(text, reviver as Parameters<typeof JSON.parse>[1]) as Json;
}

export function entries(v: Json[] | { [key: string]: Json }): [string, Json][] {
  return Array.isArray(v) ? v.map((x, i) => [String(i), x]) : Object.entries(v);
}

/** Paths of every node whose key/value, or any descendant, matches `q`. */
export function matchingPaths(
  data: Json,
  q: string,
): { paths: Set<string>; count: number } {
  const paths = new Set<string>();
  let count = 0;
  if (!q) return { paths, count };
  const needle = q.toLowerCase();

  const walk = (v: Json, path: string, key: string | null): boolean => {
    let hit = key !== null && key.toLowerCase().includes(needle);
    if (hit) count++;
    if (isContainer(v)) {
      for (const [k, child] of entries(v)) {
        if (walk(child, `${path}.${k}`, Array.isArray(v) ? null : k))
          hit = true;
      }
    } else if (String(v).toLowerCase().includes(needle)) {
      count++;
      hit = true;
    }
    if (hit) paths.add(path);
    return hit;
  };
  walk(data, "$", null);
  return { paths, count };
}

/** All container paths, for "collapse all". */
export function containerPaths(data: Json): string[] {
  const out: string[] = [];
  const walk = (v: Json, path: string) => {
    if (!isContainer(v)) return;
    out.push(path);
    for (const [k, child] of entries(v)) walk(child, `${path}.${k}`);
  };
  walk(data, "$");
  return out;
}
