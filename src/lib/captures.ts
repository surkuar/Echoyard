/**
 * Variables set from a response without a script (#89): a row names a value
 * of the response, in the same path syntax as assertions.
 */
import { pickValue } from "./assertions";
import { stringifyJson } from "./jsonPath";
import { isContainer, type Json } from "./jsonTree";
import type { Capture, CaptureScope, ProxyResponse } from "./types";
import { uid } from "./utils";

export interface Captured {
  name: string;
  value: string;
  scope: CaptureScope;
  secret: boolean;
}

export const newCapture = (partial: Partial<Capture> = {}): Capture => ({
  id: uid(),
  enabled: true,
  name: "",
  target: "",
  scope: "runtime",
  ...partial,
});

/** Whether a name suggests its value shouldn't be shown. */
export const isSecretName = (name: string): boolean =>
  /token|secret|passw|pwd|api[-_]?key|auth|session|cookie|credential|jwt/i.test(
    name,
  );

/** The target for the value at `keys` in a JSON body. */
export function bodyTarget(keys: (string | number)[]): string {
  return keys.reduce<string>((path, key) => {
    if (typeof key === "number") return `${path}[${key}]`;
    if (/^[^.[\]\s"']+$/.test(key)) return `${path}.${key}`;
    const quote = key.includes('"]') ? "'" : '"';
    return `${path}[${quote}${key}${quote}]`;
  }, "res.body");
}

/** A value as a variable holds it: text as it is, anything else as JSON. */
export function variableText(value: Json): string {
  if (typeof value === "string") return value;
  // Compact, and keeping numbers too big for a JS number.
  return isContainer(value)
    ? stringifyJson(value).replace(/\n\s*/g, "")
    : stringifyJson(value);
}

/** What the enabled rows take from `response`; missing values are skipped. */
export function captureValues(
  captures: Capture[] | undefined,
  response: ProxyResponse,
): Captured[] {
  return (captures ?? []).flatMap((c) => {
    const name = c.name.trim();
    if (!c.enabled || !name || !c.target.trim()) return [];
    const picked = pickValue(c.target, response);
    if (!picked.found) return [];
    return [
      {
        name,
        value: variableText(picked.value),
        scope: c.scope,
        secret: c.secret ?? isSecretName(name),
      },
    ];
  });
}
