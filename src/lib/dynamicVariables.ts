import { FAKE_DATA } from "./fakeData";
import { uid } from "./utils";

/**
 * Built-in variables that get a fresh value every time they're used, like
 * Postman's `{{$guid}}`. They're filled in when a request is sent (and in
 * mock templates), never stored. The `{{$random…}}` fake-data ones are in
 * fakeData.ts.
 */
export const DYNAMIC_VARIABLES: Record<
  string,
  { description: string; generate: () => string }
> = {
  $guid: { description: "A random UUID v4", generate: uid },
  $uuid: { description: "A random UUID v4", generate: uid },
  $randomUUID: { description: "A random UUID v4", generate: uid },
  $timestamp: {
    description: "The current Unix time in seconds",
    generate: () => String(Math.floor(Date.now() / 1000)),
  },
  $isoTimestamp: {
    description: "The current time as an ISO 8601 string",
    generate: () => new Date().toISOString(),
  },
  $isoDate: {
    description: "The current time as an ISO 8601 string",
    generate: () => new Date().toISOString(),
  },
  $randomInt: {
    description: "A random whole number from 0 to 999",
    generate: () => String(Math.floor(Math.random() * 1000)),
  },
  ...Object.fromEntries(
    Object.entries(FAKE_DATA).map(([name, [description, generate]]) => [
      name,
      { description, generate },
    ]),
  ),
};

export function isDynamicVariable(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(DYNAMIC_VARIABLES, name);
}

/** A fresh value for a dynamic variable, or undefined if `name` isn't one. */
export function dynamicValue(name: string): string | undefined {
  return isDynamicVariable(name)
    ? DYNAMIC_VARIABLES[name].generate()
    : undefined;
}
