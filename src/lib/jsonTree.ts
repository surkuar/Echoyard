/** Helpers for the response JSON tree viewer. Root path is "$". */

export type Json =
  null | boolean | number | string | Json[] | { [key: string]: Json };

export const isContainer = (v: Json): v is Json[] | { [key: string]: Json } =>
  v !== null && typeof v === "object";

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
