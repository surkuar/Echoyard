/**
 * Translate the common `pm.*` calls of Postman scripts to Echoyard's script
 * API (#47) and back. A script using anything else is kept, commented out, so
 * it can't stop a request that used to work.
 */

const FROM_POSTMAN: [RegExp, string][] = [
  [
    /\bpm\.response\.to\.have\.status\(\s*(\d{3})\s*\)/g,
    'assert(res.status === $1, "Expected status $1, got " + res.status)',
  ],
  [/\bpm\.environment\.(get|set)\b/g, "env.$1"],
  [/\bpm\.(?:variables|collectionVariables|globals)\.(get|set)\b/g, "vars.$1"],
  [/\bpm\.variables\.replaceIn\b/g, "vars.interpolate"],
  [/\bpostman\.setEnvironmentVariable\b/g, "env.set"],
  [/\bpostman\.getEnvironmentVariable\b/g, "env.get"],
  [/\bpostman\.setGlobalVariable\b/g, "vars.set"],
  [/\bpostman\.getGlobalVariable\b/g, "vars.get"],
  [/\bpm\.response\.json\(\)/g, "res.json()"],
  [/\bpm\.response\.text\(\)/g, "res.body"],
  [/\bpm\.response\.code\b/g, "res.status"],
  [/\bpm\.response\.status\b/g, "res.statusText"],
  [/\bpm\.response\.responseTime\b/g, "res.responseTime"],
  [/\bpm\.response\.headers\.get\b/g, "res.getHeader"],
  [/\bpm\.test\b/g, "test"],
  [/\bpm\.sendRequest\b/g, "sendRequest"],
  [/(?<![\w.$])responseBody\b/g, "res.body"],
];

/** Left over after translating, any of these can't run here. */
const POSTMAN_ONLY =
  /(?<![\w.$])(?:pm\.|postman\.|tests\[|responseCode\b|require\s*\()/;

const NOT_RUN =
  "// Not run: this script uses Postman features Echoyard doesn't have.";

export function fromPostmanScript(code: string): {
  code: string;
  disabled: boolean;
} {
  const translated = FROM_POSTMAN.reduce(
    (text, [pattern, to]) => text.replace(pattern, to),
    code,
  );
  if (!POSTMAN_ONLY.test(translated))
    return { code: translated, disabled: false };
  return {
    code: [NOT_RUN, ...code.split("\n").map((l) => `// ${l}`)].join("\n"),
    disabled: true,
  };
}

const TO_POSTMAN: [RegExp, string][] = [
  [/(?<![\w.$])env\.(get|set)\b/g, "pm.environment.$1"],
  [/(?<![\w.$])vars\.(get|set)\b/g, "pm.variables.$1"],
  [/(?<![\w.$])vars\.interpolate\b/g, "pm.variables.replaceIn"],
  [/(?<![\w.$])res\.json\(\)/g, "pm.response.json()"],
  [/(?<![\w.$])res\.body\b/g, "pm.response.text()"],
  [/(?<![\w.$])res\.statusText\b/g, "pm.response.status"],
  [/(?<![\w.$])res\.status\b/g, "pm.response.code"],
  [/(?<![\w.$])res\.responseTime\b/g, "pm.response.responseTime"],
  [/(?<![\w.$])res\.getHeader\b/g, "pm.response.headers.get"],
  [/(?<![\w.$])test\(/g, "pm.test("],
  [/(?<![\w.$])sendRequest\(/g, "pm.sendRequest("],
];

export const toPostmanScript = (code: string): string =>
  TO_POSTMAN.reduce((text, [pattern, to]) => text.replace(pattern, to), code);
