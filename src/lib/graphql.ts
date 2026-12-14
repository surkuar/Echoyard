/**
 * GraphQL requests (#56): a query and its variables, sent as a JSON body of
 * {"query", "variables", "operationName"}.
 */
import { reindentJson } from "./format";
import type { GraphqlBody } from "./types";

export const emptyGraphql = (): GraphqlBody => ({
  query: "",
  variables: "",
  operationName: "",
});

/** Strings and comments (matched so their contents are skipped), then names. */
const TOKEN =
  /"""(?:\\"""|[\s\S])*?"""|"(?:\\.|[^"\\\n])*"|#[^\n]*|[{}()]|[A-Za-z_]\w*/g;

/** The names of the named operations in a query document, in order. */
export function operationNames(query: string): string[] {
  const tokens = (query.match(TOKEN) ?? []).filter(
    (t) => !t.startsWith('"') && !t.startsWith("#"),
  );
  const names: string[] = [];
  let depth = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === "{" || t === "(") depth++;
    else if (t === "}" || t === ")") depth--;
    else if (depth === 0 && t === "fragment")
      i++; // its name isn't one
    else if (depth === 0 && /^(query|mutation|subscription)$/.test(t)) {
      const name = tokens[i + 1];
      if (name && /^[A-Za-z_]/.test(name)) {
        names.push(name);
        i++;
      }
    }
  }
  return names;
}

/**
 * Which operationName to send: the chosen one if the query still has it, else
 * the first when there are several (the server needs one), else none.
 */
export function chosenOperation({ query, operationName }: GraphqlBody): string {
  const names = operationNames(query);
  if (names.includes(operationName)) return operationName;
  return names.length > 1 ? names[0] : "";
}

/** Why `variables` can't be sent, or null if it can. Empty is fine. */
export function variablesError(variables: string): string | null {
  if (!variables.trim()) return null;
  try {
    const value: unknown = JSON.parse(variables);
    if (value === null || (typeof value === "object" && !Array.isArray(value)))
      return null;
    return 'GraphQL variables must be a JSON object, e.g. {"id": 1}.';
  } catch (err) {
    return `GraphQL variables aren't valid JSON: ${(err as Error).message}`;
  }
}

/** Drop the whitespace between tokens of valid JSON. */
const compactJson = (text: string) =>
  text.replace(/("(?:\\.|[^"\\])*")|\s+/g, (_m, str: string) => str ?? "");

/**
 * The JSON body to send. The variables' text is put in as written, not
 * re-serialized, so large numbers such as 64-bit IDs keep every digit.
 * `resolve` fills in {{variables}}.
 */
export function graphqlRequestBody(
  body: GraphqlBody,
  resolve: (text: string) => string = (t) => t,
): string {
  const query = resolve(body.query);
  const variables = resolve(body.variables).trim();
  const operationName = chosenOperation({ ...body, query });
  const parts = [`"query":${JSON.stringify(query)}`];
  if (variables)
    parts.push(
      `"variables":${variablesError(variables) ? variables : compactJson(variables)}`,
    );
  if (operationName)
    parts.push(`"operationName":${JSON.stringify(operationName)}`);
  return `{${parts.join(",")}}`;
}

/** Each top-level member of a valid JSON object, as its raw value text. */
function rawMembers(json: string): Map<string, string> {
  const members = new Map<string, string>();
  const tokens = /"(?:\\.|[^"\\])*"|[{}[\]:,]/g;
  let depth = 0;
  let key: string | null = null;
  let start = -1;
  let last = "";
  for (const m of json.matchAll(tokens)) {
    const t = m[0];
    if (depth === 1 && (t === "," || t === "}") && key !== null) {
      members.set(key, json.slice(start, m.index).trim());
      key = null;
    }
    if (depth === 1 && t === ":") start = m.index + 1;
    else if (depth === 1 && t[0] === '"' && (last === "{" || last === ","))
      key = JSON.parse(t) as string;
    if (t === "{" || t === "[") depth++;
    else if (t === "}" || t === "]") depth--;
    last = t;
  }
  return members;
}

const DOCUMENT =
  /^\s*(?:#[^\n]*\n\s*)*(?:(?:query|mutation|subscription)\b[^{]*\{|fragment\s+\w+\s+on\b|\{)/;

/**
 * Read a JSON body as a GraphQL one, or null if it doesn't look like one.
 * Anything with other members (such as "extensions") is left as it is.
 */
export function parseGraphqlJson(text: string): GraphqlBody | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const known = ["query", "variables", "operationName"];
  if (Object.keys(o).some((k) => !known.includes(k))) return null;
  if (typeof o.query !== "string" || !DOCUMENT.test(o.query)) return null;
  if (o.operationName != null && typeof o.operationName !== "string")
    return null;
  // Some tools send the variables as a string of JSON.
  let variables = "";
  if (typeof o.variables === "string") variables = o.variables;
  else if (o.variables != null) {
    if (typeof o.variables !== "object" || Array.isArray(o.variables))
      return null;
    variables = reindentJson(rawMembers(text).get("variables")!);
  }
  return {
    query: o.query,
    variables,
    operationName: (o.operationName as string | null | undefined) ?? "",
  };
}
