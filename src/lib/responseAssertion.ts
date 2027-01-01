import { parsePath, pickValue } from "./assertions";
import { bodyTarget, variableText } from "./captures";
import { isContainer, LosslessNumber, type Json } from "./jsonTree";
import type { AssertOperator, ProxyResponse } from "./types";
import { VARIABLE_PATTERN } from "./variables";

export interface AssertionPick {
  target: string;
  value: Json;
}

export const RESPONSE_ASSERT_OPERATORS = [
  "eq",
  "isDefined",
  "isType",
  "contains",
] as const;

/** Assertion targets and expected values use variable interpolation at send time. */
export function hasAssertionPlaceholder(text: string): boolean {
  return text.search(VARIABLE_PATTERN) !== -1;
}

export function bodyAssertionPick(
  keys: (string | number)[],
  value: Json,
): AssertionPick | null {
  const target = bodyTarget(keys);
  if (hasAssertionPlaceholder(target)) return null;
  // The assertion path grammar doesn't escape quoted keys. Do not add an
  // assertion for a path that cannot round-trip to the selected value.
  const parsed = parsePath(target.slice("res.body".length));
  return parsed?.length === keys.length &&
    parsed.every((k, i) => k === String(keys[i]))
    ? { target, value }
    : null;
}

export function responseAssertionPick(
  response: ProxyResponse,
  target: string,
): AssertionPick | null {
  if (hasAssertionPlaceholder(target)) return null;
  const picked = pickValue(target, response);
  return picked.found ? { target, value: picked.value } : null;
}

export function assertionExpected(
  value: Json,
  operator: AssertOperator,
): string {
  if (operator === "isDefined") return "";
  if (operator === "isType") {
    if (value === null) return "null";
    if (Array.isArray(value)) return "array";
    if (value instanceof LosslessNumber) return "number";
    return typeof value;
  }
  if (operator === "contains" && isContainer(value)) {
    return Array.isArray(value)
      ? value.length
        ? variableText(value[0])
        : ""
      : (Object.keys(value)[0] ?? "");
  }
  return variableText(value);
}
