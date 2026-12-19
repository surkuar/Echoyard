/**
 * Assertions (#48): simple checks on a response, written as a table instead of
 * code. A target picks a value from the response, an operator compares it
 * with the expected text, and each row gives a pass or fail with a reason.
 */
import type {
  Assertion,
  AssertOperator,
  ProxyResponse,
  TestResult,
} from "./types";
import { parseSchema, schemaErrors } from "./jsonSchema";
import { LosslessNumber, parseJson, type Json } from "./jsonTree";
import { interpolate, type VariableMap } from "./variables";
import { uid } from "./utils";

/** Targets offered in the editor's suggestions. */
export const ASSERT_TARGETS = [
  "res.status",
  "res.responseTime",
  "res.body",
  "res.body.",
  "res.headers.content-type",
];

/** Operators that don't use the expected value. */
export const UNARY_OPERATORS: ReadonlySet<AssertOperator> = new Set([
  "isDefined",
]);

export const OPERATOR_LABELS: Record<AssertOperator, string> = {
  eq: "equals",
  neq: "does not equal",
  gt: "greater than",
  lt: "less than",
  contains: "contains",
  matches: "matches regex",
  isDefined: "is defined",
  isType: "is of type",
  matchesSchema: "matches JSON Schema",
};

export const ASSERT_TYPES = [
  "string",
  "number",
  "integer",
  "boolean",
  "null",
  "array",
  "object",
];

export function newAssertion(partial: Partial<Assertion> = {}): Assertion {
  return {
    id: uid(),
    enabled: true,
    target: "",
    operator: "eq",
    expected: "",
    ...partial,
  };
}

/** A value picked from the response, or `undefined` when it isn't there. */
type Picked = { found: true; value: Json } | { found: false; why: string };

/**
 * Split a body path such as `data.items[0].id` or `["a b"].c` into keys.
 * Returns null when the path can't be read.
 */
export function parsePath(path: string): string[] | null {
  const keys: string[] = [];
  let i = 0;
  while (i < path.length) {
    const c = path[i];
    if (c === ".") {
      i++;
      continue;
    }
    if (c === "[") {
      const quote = path[i + 1];
      if (quote === '"' || quote === "'") {
        const end = path.indexOf(quote + "]", i + 2);
        if (end < 0) return null;
        keys.push(path.slice(i + 2, end));
        i = end + 2;
      } else {
        const end = path.indexOf("]", i);
        if (end < 0) return null;
        keys.push(path.slice(i + 1, end).trim());
        i = end + 1;
      }
      continue;
    }
    let end = i;
    while (end < path.length && path[end] !== "." && path[end] !== "[") end++;
    keys.push(path.slice(i, end));
    i = end;
  }
  return keys;
}

function walk(data: Json, keys: string[]): Picked {
  let cur: Json = data;
  for (let k = 0; k < keys.length; k++) {
    const key = keys[k];
    const at = keys.slice(0, k + 1).join(".");
    if (Array.isArray(cur)) {
      const n = Number(key);
      if (!Number.isInteger(n) || n < 0 || n >= cur.length)
        return { found: false, why: `body.${at} is not there` };
      cur = cur[n];
    } else if (
      cur !== null &&
      typeof cur === "object" &&
      !(cur instanceof LosslessNumber) &&
      Object.hasOwn(cur, key)
    ) {
      cur = cur[key];
    } else {
      return { found: false, why: `body.${at} is not there` };
    }
  }
  return { found: true, value: cur };
}

/** Parses the body once, the first time an assertion needs it. */
function bodyReader(res: ProxyResponse) {
  let parsed: { ok: true; data: Json } | { ok: false } | undefined;
  return (): { ok: true; data: Json } | { ok: false } => {
    if (!parsed) {
      try {
        parsed =
          res.bodyEncoding === "utf8"
            ? { ok: true, data: parseJson(res.body) }
            : { ok: false };
      } catch {
        parsed = { ok: false };
      }
    }
    return parsed;
  };
}

/** The value of the response that `target` names. */
export const pickValue = (target: string, res: ProxyResponse): Picked =>
  pick(target, res, bodyReader(res));

function pick(
  target: string,
  res: ProxyResponse,
  body: ReturnType<typeof bodyReader>,
): Picked {
  const t = target.trim().replace(/^res\./, "");
  if (t === "status") return { found: true, value: res.status };
  if (t === "statusText") return { found: true, value: res.statusText };
  if (t === "responseTime") return { found: true, value: res.timeMs };
  if (t === "size") return { found: true, value: res.sizeBytes };
  if (t.startsWith("headers.")) {
    const name = t.slice("headers.".length).toLowerCase();
    const values = res.headers
      .filter(([k]) => k.toLowerCase() === name)
      .map(([, v]) => v);
    return values.length
      ? { found: true, value: values.join(", ") }
      : { found: false, why: `There is no ${name} header` };
  }
  if (t.startsWith("cookies.")) {
    const name = t.slice("cookies.".length);
    const cookie = res.cookies.find((c) => c.name === name);
    return cookie
      ? { found: true, value: cookie.value }
      : { found: false, why: `There is no ${name} cookie` };
  }
  if (t === "body") {
    const b = body();
    if (b.ok) return { found: true, value: b.data };
    return res.bodyEncoding === "utf8"
      ? { found: true, value: res.body }
      : { found: false, why: "The body is binary" };
  }
  if (t.startsWith("body.") || t.startsWith("body[")) {
    const b = body();
    if (!b.ok) return { found: false, why: "The body is not JSON" };
    const keys = parsePath(t.slice(4));
    if (!keys) return { found: false, why: `Can't read the path ${target}` };
    return walk(b.data, keys);
  }
  return {
    found: false,
    why: `Unknown target "${target}". Use res.status, res.responseTime, res.headers.<name>, res.cookies.<name> or res.body.<path>.`,
  };
}

/** Short text for a value, as shown in a failure message. */
export function show(v: Json): string {
  if (typeof v === "string") return JSON.stringify(v);
  if (v instanceof LosslessNumber) return v.source;
  const text = JSON.stringify(v, (_k, x: unknown) =>
    x instanceof LosslessNumber ? Number(x.source) : x,
  );
  return text.length > 120 ? `${text.slice(0, 117)}...` : text;
}

const asNumber = (v: Json): number | null => {
  if (typeof v === "number") return v;
  if (v instanceof LosslessNumber) return Number(v.source);
  if (typeof v === "string" && v.trim() !== "" && !isNaN(Number(v)))
    return Number(v);
  return null;
};

function typeOf(v: Json): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  if (v instanceof LosslessNumber) return "number";
  return typeof v;
}

const INTEGER = /^-?\d+$/;

/**
 * Same number? Integers compare exactly (so 64-bit IDs that round to the same
 * JS number stay different); other numbers compare by value, so 1.0 equals 1.
 */
function sameNumber(a: string, b: string): boolean {
  if (a === b) return true;
  if (INTEGER.test(a) && INTEGER.test(b)) return BigInt(a) === BigInt(b);
  const x = Number(a);
  return !isNaN(x) && x === Number(b);
}

const numberText = (v: Json): string | null =>
  typeof v === "number"
    ? String(v)
    : v instanceof LosslessNumber
      ? v.source
      : null;

/** Deep equality by value: key order doesn't matter, numbers by value. */
export function jsonEquals(a: Json, b: Json): boolean {
  if (a === b) return true;
  const na = numberText(a);
  const nb = numberText(b);
  if (na !== null || nb !== null)
    return na !== null && nb !== null && sameNumber(na, nb);
  if (
    a === null ||
    b === null ||
    typeof a !== "object" ||
    typeof b !== "object"
  )
    return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length)
      return false;
    return a.every((x, i) => jsonEquals(x, b[i]));
  }
  // Numbers (LosslessNumber included) were handled above.
  const oa = a as Record<string, Json>;
  const ob = b as Record<string, Json>;
  const keys = Object.keys(oa);
  if (keys.length !== Object.keys(ob).length) return false;
  return keys.every((k) => Object.hasOwn(ob, k) && jsonEquals(oa[k], ob[k]));
}

/** Same value? Numbers compare as numbers, objects and arrays by value. */
function equals(actual: Json, expected: string): boolean {
  if (typeof actual === "string") return actual === expected;
  const n = numberText(actual);
  if (n !== null) {
    const e = expected.trim();
    return e !== "" && sameNumber(n, e);
  }
  if (actual === null || typeof actual === "boolean")
    return String(actual) === expected.trim();
  try {
    return jsonEquals(actual, parseJson(expected));
  } catch {
    return false;
  }
}

function parseRegex(text: string): RegExp {
  const m = /^\/([\s\S]*)\/([dgimsuvy]*)$/.exec(text);
  return m ? new RegExp(m[1], m[2]) : new RegExp(text);
}

/** Pass or fail, and why. */
function check(
  op: AssertOperator,
  actual: Json,
  expected: string,
): [boolean, string] {
  const got = `got ${show(actual)}`;
  switch (op) {
    case "eq":
      return [equals(actual, expected), got];
    case "neq":
      return [!equals(actual, expected), got];
    case "gt":
    case "lt": {
      const a = asNumber(actual);
      const e = Number(expected);
      if (a === null) return [false, `${got}, which is not a number`];
      if (expected.trim() === "" || isNaN(e))
        return [false, `"${expected}" is not a number`];
      return [op === "gt" ? a > e : a < e, got];
    }
    case "contains":
      if (typeof actual === "string") return [actual.includes(expected), got];
      if (Array.isArray(actual))
        return [actual.some((x) => equals(x, expected)), got];
      if (actual !== null && typeof actual === "object")
        return [
          !(actual instanceof LosslessNumber) &&
            Object.hasOwn(actual, expected),
          `keys ${show(Object.keys(actual))}`,
        ];
      return [String(actual).includes(expected), got];
    case "matches": {
      let re: RegExp;
      try {
        re = parseRegex(expected);
      } catch (err) {
        return [false, `Invalid regex: ${(err as Error).message}`];
      }
      const text =
        typeof actual === "string"
          ? actual
          : show(actual).replace(/^"|"$/g, "");
      return [re.test(text), got];
    }
    case "isDefined":
      return [true, got];
    case "matchesSchema":
      try {
        const errors = schemaErrors(actual, parseSchema(expected));
        return [!errors.length, errors.join("; ") || "Matches the schema"];
      } catch (err) {
        return [false, (err as Error).message];
      }
    case "isType": {
      const want = expected.trim().toLowerCase();
      if (!ASSERT_TYPES.includes(want))
        return [
          false,
          `Unknown type "${expected}". Use ${ASSERT_TYPES.join(", ")}.`,
        ];
      const type = typeOf(actual);
      if (want === "integer") {
        const n = asNumber(actual);
        return [
          type === "number" && n !== null && Number.isInteger(n),
          `got ${type} ${show(actual)}`,
        ];
      }
      return [type === want, `got ${type}`];
    }
  }
}

/** Run the enabled assertions with a target against a response. */
export function runAssertions(
  assertions: Assertion[] | undefined,
  res: ProxyResponse,
  vars: VariableMap = {},
): TestResult[] {
  const body = bodyReader(res);
  return (assertions ?? [])
    .filter((a) => a.enabled && a.target.trim())
    .map((a) => {
      const target = interpolate(a.target.trim(), vars);
      const unary = UNARY_OPERATORS.has(a.operator);
      const expected = unary ? "" : interpolate(a.expected, vars);
      // A schema is too long to be part of the name.
      const name =
        unary || a.operator === "matchesSchema"
          ? `${target} ${a.operator}`
          : `${target} ${a.operator} ${expected}`;
      const picked = pick(target, res, body);
      if (!picked.found)
        return { id: a.id, name, passed: false, message: picked.why };
      const [passed, message] = check(a.operator, picked.value, expected);
      return { id: a.id, name, passed, message };
    });
}

export function summarize(tests: TestResult[]): {
  passed: number;
  total: number;
} {
  return { passed: tests.filter((t) => t.passed).length, total: tests.length };
}
