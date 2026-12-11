import type { Environment, KeyValue } from "../types";
import { uid } from "../utils";

/**
 * Convert environments to and from Postman's environment export format
 * (`*.postman_environment.json`).
 */

export interface PostmanEnvironment {
  id?: string;
  name: string;
  values: {
    key: string;
    value: string;
    type?: string;
    enabled?: boolean;
  }[];
  _postman_variable_scope?: string;
  _postman_exported_at?: string;
  _postman_exported_using?: string;
}

/**
 * Secret variables keep Postman's "secret" type. Their values are left out
 * unless `includeSecrets` is set.
 */
export function toPostmanEnvironment(
  env: Environment,
  { includeSecrets = false }: { includeSecrets?: boolean } = {},
): PostmanEnvironment {
  return {
    id: env.id,
    name: env.name,
    values: env.variables
      .filter((v) => v.key || v.value)
      .map((v) => ({
        key: v.key,
        value: v.secret && !includeSecrets ? "" : v.value,
        type: v.secret ? "secret" : "default",
        enabled: v.enabled,
      })),
    _postman_variable_scope: "environment",
    _postman_exported_at: new Date().toISOString(),
    _postman_exported_using: "Echoyard",
  };
}

/** True for objects shaped like a Postman environment export. */
export function isPostmanEnvironment(json: unknown): boolean {
  const d = json as Partial<PostmanEnvironment> | null;
  return (
    !!d &&
    typeof d === "object" &&
    Array.isArray(d.values) &&
    (d._postman_variable_scope === "environment" ||
      d._postman_variable_scope === "globals" ||
      typeof d.name === "string")
  );
}

export interface EnvironmentImport {
  name: string;
  variables: KeyValue[];
  warnings: string[];
}

/** Parse a Postman environment (or globals) export. Throws if it isn't one. */
export function fromPostmanEnvironment(json: unknown): EnvironmentImport {
  if (!isPostmanEnvironment(json)) {
    throw new Error(
      'This isn\'t a Postman environment (expected "name" and "values").',
    );
  }
  const d = json as PostmanEnvironment;
  const warnings: string[] = [];
  const variables: KeyValue[] = [];
  for (const v of d.values) {
    if (!v || typeof v !== "object" || !v.key) continue;
    variables.push({
      id: uid(),
      key: String(v.key),
      value:
        v.value === undefined || v.value === null
          ? ""
          : typeof v.value === "string"
            ? v.value
            : JSON.stringify(v.value),
      enabled: v.enabled !== false,
      ...(v.type === "secret" ? { secret: true } : {}),
    });
  }
  const fallback =
    d._postman_variable_scope === "globals" ? "Globals" : "Imported";
  return {
    name: (typeof d.name === "string" && d.name.trim()) || fallback,
    variables,
    warnings,
  };
}
