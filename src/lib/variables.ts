import {
  DYNAMIC_VARIABLES,
  dynamicValue,
  isDynamicVariable,
} from "./dynamicVariables";
import type { Environment, KeyValue } from "./types";

/** Matches {{ name }} placeholders. Names may contain letters, digits, _ - . $ */
export const VARIABLE_PATTERN = /\{\{\s*([\w.$-]+)\s*\}\}/g;

export type VariableMap = Record<string, string>;

/** Marks a VariableMap whose {{$dynamic}} variables should be filled in. */
const DYNAMIC = Symbol("dynamic");

/**
 * The same variables, plus built-in dynamic ones such as {{$guid}} and
 * {{$timestamp}} (a fresh value at each use). Use it only when actually
 * sending, so code snippets keep the placeholder. Environment variables with
 * the same name win.
 */
export function withDynamicVariables(vars: VariableMap): VariableMap {
  return Object.assign({ ...vars }, { [DYNAMIC]: true });
}

const has = (vars: VariableMap, name: string) =>
  Object.prototype.hasOwnProperty.call(vars, name);

function lookup(vars: VariableMap, name: string): string | undefined {
  if (has(vars, name)) return vars[name];
  if ((vars as Record<symbol, unknown>)[DYNAMIC]) return dynamicValue(name);
  return undefined;
}

/** What variableMap does with secret variables. */
export type SecretMode =
  /** Use the real value: for sending. */
  | "include"
  /** Leave them out, so {{name}} stays as is: for snippets and exports. */
  | "omit"
  /** Show a mask instead of the value: for highlighting and hovers. */
  | "mask";

export const SECRET_MASK = "••••••";

/** Enabled variables of an environment as a lookup map. */
export function variableMap(
  env: Environment | undefined | null,
  secrets: SecretMode = "include",
): VariableMap {
  const map: VariableMap = {};
  for (const v of env?.variables ?? []) {
    if (!v.enabled || !v.key) continue;
    if (!v.secret || secrets === "include") map[v.key] = v.value;
    else if (secrets === "mask") map[v.key] = v.value ? SECRET_MASK : "";
  }
  return map;
}

/** Whether an environment has any secret variables with a value. */
export const hasSecrets = (env: Environment | undefined | null): boolean =>
  !!env?.variables.some((v) => v.secret && v.value);

/** A copy of the environment with secret values blanked, for exports. */
export function withoutSecretValues(env: Environment): Environment {
  return {
    ...env,
    variables: env.variables.map((v) => (v.secret ? { ...v, value: "" } : v)),
  };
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
  return input.replace(VARIABLE_PATTERN, (match, name: string) => {
    const value = lookup(vars, name);
    return value === undefined ? match : encode(value);
  });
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
  variable?: {
    name: string;
    resolved: boolean;
    value?: string;
    /** Set for a built-in like {{$guid}}: what it becomes when sent. */
    dynamic?: string;
  };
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
    const defined = has(vars, name);
    const dynamic =
      !defined && isDynamicVariable(name)
        ? DYNAMIC_VARIABLES[name].description
        : undefined;
    out.push({
      text: m[0],
      variable: {
        name,
        resolved: defined || dynamic !== undefined,
        value: defined ? vars[name] : undefined,
        ...(dynamic ? { dynamic } : {}),
      },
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
    if (!has(vars, m[1]) && !isDynamicVariable(m[1])) names.add(m[1]);
  }
  return [...names];
}

export interface VariableCompletion {
  /** Where the typed part of the name starts (just after `{{ `). */
  from: number;
  /** Where the replaced text ends (after any `name}}` already there). */
  to: number;
  /** What has been typed of the name so far. */
  query: string;
  /** Matching names: ones starting with the query first. */
  options: string[];
}

/**
 * If the caret is inside an unfinished `{{name`, the variable names that
 * could complete it. `names` should include the dynamic ones if wanted.
 */
export function completeVariable(
  text: string,
  caret: number,
  names: string[],
  limit = 8,
): VariableCompletion | null {
  const before = /\{\{\s*([\w.$-]*)$/.exec(text.slice(0, caret));
  if (!before) return null;
  const query = before[1];
  const from = caret - query.length;
  // Replace the rest of the name and a closing }} if they're already there.
  const after = /^[\w.$-]*(\s*\}\})?/.exec(text.slice(caret))!;
  const to = caret + after[0].length;
  const q = query.toLowerCase();
  const unique = [...new Set(names)].filter((n) => n && n !== query);
  const starts = unique.filter((n) => n.toLowerCase().startsWith(q));
  const contains = unique.filter(
    (n) => !n.toLowerCase().startsWith(q) && n.toLowerCase().includes(q),
  );
  const options = [...starts, ...contains].slice(0, limit);
  return options.length ? { from, to, query, options } : null;
}

/** Text with a completion applied, and where the caret goes after it. */
export function applyVariableCompletion(
  text: string,
  completion: Pick<VariableCompletion, "from" | "to">,
  name: string,
): { text: string; caret: number } {
  const insert = `${name}}}`;
  return {
    text: text.slice(0, completion.from) + insert + text.slice(completion.to),
    caret: completion.from + insert.length,
  };
}

/** Names to offer after `{{`: the environment's, then the dynamic ones. */
export function variableNames(vars: VariableMap): string[] {
  return [...Object.keys(vars), ...Object.keys(DYNAMIC_VARIABLES)];
}
