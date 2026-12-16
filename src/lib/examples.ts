/**
 * Saved response examples (#88): kept with a request, shown read-only, and
 * turned into mock routes.
 */
import { newMockRoute, normalizePath } from "./mock";
import { flattenRequests } from "./tree";
import type {
  CollectionFolder,
  KeyValue,
  MockRoute,
  ProxyResponse,
  RawLanguage,
  ResponseExample,
} from "./types";
import { uid } from "./utils";

/** Longer bodies would fill the browser's storage quickly. */
export const MAX_EXAMPLE_BODY = 200_000;

/** Headers that are about one connection or person, not the answer. */
const DROPPED =
  /^(set-cookie|content-length|content-encoding|transfer-encoding|connection|keep-alive|date)$/i;

export const contentTypeOf = (headers: [string, string][]): string =>
  headers.find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? "";

export const languageOf = (contentType: string): RawLanguage =>
  /json/i.test(contentType)
    ? "json"
    : /xml/i.test(contentType)
      ? "xml"
      : "text";

/** Keep `response` as an example. Throws when it can't be one. */
export function exampleFromResponse(
  response: ProxyResponse,
  name: string,
): ResponseExample {
  if (response.bodyEncoding !== "utf8")
    throw new Error("Only text responses can be saved as examples.");
  if (response.body.length > MAX_EXAMPLE_BODY)
    throw new Error("This response is too big to save as an example.");
  return {
    id: uid(),
    name: name.trim() || `${response.status} ${response.statusText}`.trim(),
    status: response.status,
    statusText: response.statusText,
    headers: response.headers.filter(([k]) => !DROPPED.test(k)),
    body: response.body,
  };
}

/** An example as the response pane shows it. */
export function exampleResponse(
  example: ResponseExample,
  url: string,
): ProxyResponse {
  return {
    ok: true,
    status: example.status,
    statusText: example.statusText,
    headers: example.headers,
    cookies: [],
    body: example.body,
    bodyEncoding: "utf8",
    contentType: contentTypeOf(example.headers),
    sizeBytes: new TextEncoder().encode(example.body).length,
    timeMs: 0,
    url,
    example: example.name,
  };
}

/** The path of a request's URL, {{id}} segments as the mock's :id. */
export function mockPath(url: string): string {
  let path = url.trim().split(/[?#]/)[0];
  if (/^[a-z][\w+.-]*:\/\//i.test(path))
    path = path.replace(/^[a-z][\w+.-]*:\/\/[^/]*/i, "");
  // A leading {{baseUrl}}, or a host written without a scheme.
  else if (!path.startsWith("/"))
    path = path.replace(/^(\{\{[^}]*\}\}[^/]*|[^/]*[.:][^/]*|localhost)/i, "");
  return normalizePath(
    path.replace(/\{\{\s*([\w.$-]+)\s*\}\}/g, (_, name: string) => `:${name}`),
  );
}

const headerRows = (headers: [string, string][]): KeyValue[] =>
  headers
    .filter(([k]) => !DROPPED.test(k))
    .map(([key, value]) => ({ id: uid(), key, value, enabled: true }));

/**
 * A mock route for each example in `collection`. Where several answer the
 * same method and path, all but the first are switched off.
 */
export function routesFromExamples(collection: CollectionFolder): MockRoute[] {
  const taken = new Set<string>();
  return flattenRequests([collection]).flatMap(({ node: { request } }) => {
    if (request.kind) return [];
    return (request.examples ?? []).map((example) => {
      const path = mockPath(request.url);
      const key = `${request.method} ${path}`;
      const enabled = !taken.has(key);
      taken.add(key);
      return newMockRoute({
        name: `${request.name}: ${example.name}`,
        enabled,
        method: request.method,
        path,
        status:
          example.status >= 200 && example.status <= 599 ? example.status : 200,
        headers: headerRows(example.headers),
        body: example.body,
        bodyLanguage: languageOf(contentTypeOf(example.headers)),
      });
    });
  });
}
