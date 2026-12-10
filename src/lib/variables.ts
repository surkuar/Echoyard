import type { Environment, KeyValue } from "./types";

/** Matches {{ name }} placeholders. Names may contain letters, digits, _ - . $ */
export const VARIABLE_PATTERN = /\{\{\s*([\w.$-]+)\s*\}\}/g;

export type VariableMap = Record<string, string>;

/** Enabled variables of an environment as a lookup map. */
export function variableMap(env: Environment | undefined | null): VariableMap {
  const map: VariableMap = {};
  for (const v of env?.variables ?? []) {
    if (v.enabled && v.key) map[v.key] = v.value;
  }
  return map;
}

/**
 * Replace {{name}} placeholders with values from `vars`. Unknown variables are
 * left untouched so the user can see what didn't resolve. Values are not
 * re-scanned, so a value containing {{x}} won't recurse. `encode` lets callers
 * escape substituted values for where they appear (e.g. a query string).
 */
export function interpolate(
  input: string,
  vars: VariableMap,
  /** Applied to substituted values only, never to the literal text. */
  encode: (value: string) => string = (v) => v,
): string {
  if (!input.includes("{{")) return input;
  return input.replace(VARIABLE_PATTERN, (match, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name)
      ? encode(vars[name])
      : match,
  );
}

export function interpolateRows(
  rows: KeyValue[],
  vars: VariableMap,
): KeyValue[] {
  return rows.map((r) => ({
    ...r,
    key: interpolate(r.key, vars),
    value: interpolate(r.value, vars),
  }));
}

export interface TextSegment {
  text: string;
  /** Set when this segment is a {{variable}}. */
  variable?: { name: string; resolved: boolean; value?: string };
}

/** Split text into plain and {{variable}} segments, for highlighting. */
export function segmentVariables(
  input: string,
  vars: VariableMap,
): TextSegment[] {
  const out: TextSegment[] = [];
  let last = 0;
  for (const m of input.matchAll(VARIABLE_PATTERN)) {
    const start = m.index ?? 0;
    if (start > last) out.push({ text: input.slice(last, start) });
    const name = m[1];
    const resolved = Object.prototype.hasOwnProperty.call(vars, name);
    out.push({
      text: m[0],
      variable: { name, resolved, value: resolved ? vars[name] : undefined },
    });
    last = start + m[0].length;
  }
  if (last < input.length) out.push({ text: input.slice(last) });
  return out;
}

/** Names of {{variables}} used in `input` that `vars` doesn't define. */
export function unresolvedVariables(
  input: string,
  vars: VariableMap,
): string[] {
  const names = new Set<string>();
  for (const m of input.matchAll(VARIABLE_PATTERN)) {
    if (!Object.prototype.hasOwnProperty.call(vars, m[1])) names.add(m[1]);
  }
  return [...names];
}
