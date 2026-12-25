import type { ProxyRequest, ProxyResult } from "./types";
import { interpolateUrl, withDefaultScheme } from "./url";
import { unresolvedVariables, type VariableMap } from "./variables";

/**
 * Read a text document, such as an API spec, from a URL that may contain
 * {{variables}}. Throws an Error with a message fit to show.
 */
export async function fetchText(
  url: string,
  variables: VariableMap,
  transport: (request: ProxyRequest) => Promise<ProxyResult>,
): Promise<string> {
  const missing = unresolvedVariables(url, variables);
  if (missing.length)
    throw new Error(
      `The URL uses ${missing.map((n) => `{{${n}}}`).join(", ")}, which has no value here.`,
    );
  const result = await transport({
    method: "GET",
    url: withDefaultScheme(interpolateUrl(url.trim(), variables)),
    headers: [
      ["Accept", "application/json, application/yaml, text/yaml, */*;q=0.8"],
    ],
  });
  if (!result.ok) throw new Error(result.error);
  if (result.status < 200 || result.status > 299)
    throw new Error(
      `The server answered ${`${result.status} ${result.statusText}`.trim()} instead of a document.`,
    );
  if (result.truncated)
    throw new Error("The document is too big to read in full.");
  // YAML is often served as a type that isn't known to be text.
  return result.bodyEncoding === "base64"
    ? new TextDecoder().decode(
        Uint8Array.from(atob(result.body), (c) => c.charCodeAt(0)),
      )
    : result.body;
}
