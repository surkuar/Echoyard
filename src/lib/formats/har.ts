import { buildProxyRequest } from "../buildProxyRequest";
import { parseGraphqlJson } from "../graphql";
import type {
  BodyConfig,
  CollectionFolder,
  CollectionNode,
  HistoryEntry,
  HttpMethod,
  KeyValue,
  RawLanguage,
} from "../types";
import { HTTP_METHODS } from "../types";
import { paramsFromUrl, splitUrl } from "../url";
import { newRequest, uid } from "../utils";
import type { VariableMap } from "../variables";

/**
 * Import HTTP Archive (HAR 1.2) files, as saved by browser dev tools, and
 * export request history as HAR.
 * http://www.softwareishard.com/blog/har-12-spec/
 */

interface HarNameValue {
  name: string;
  value?: string;
  fileName?: string;
  contentType?: string;
}

interface HarRequest {
  method: string;
  url: string;
  httpVersion?: string;
  headers?: HarNameValue[];
  cookies?: HarNameValue[];
  queryString?: HarNameValue[];
  postData?: { mimeType?: string; text?: string; params?: HarNameValue[] };
  headersSize?: number;
  bodySize?: number;
}

interface HarEntry {
  startedDateTime?: string;
  time?: number;
  request: HarRequest;
  response?: { status?: number; [key: string]: unknown };
  _resourceType?: string;
  _webSocketMessages?: unknown[];
}

export interface Har {
  log: {
    version: string;
    creator: { name: string; version: string };
    entries: HarEntry[];
    comment?: string;
    pages?: unknown[];
  };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  !!v && typeof v === "object" && !Array.isArray(v);

/** True for objects shaped like a HAR file. */
export function isHar(json: unknown): boolean {
  return isObj(json) && isObj(json.log) && Array.isArray(json.log.entries);
}

/**
 * Headers not to copy into a request: HTTP/2 pseudo-headers (":authority"),
 * hop-by-hop headers, and ones the proxy or fetch work out themselves.
 */
const SKIP_HEADERS = new Set([
  "host",
  "content-length",
  "connection",
  "keep-alive",
  "proxy-connection",
  "transfer-encoding",
  "upgrade",
  "te",
  "trailer",
]);

const decode = (s: string) => {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
};

const row = (key: string, value: string): KeyValue => ({
  id: uid(),
  key,
  value,
  enabled: true,
});

function languageFor(mime: string): RawLanguage {
  if (/json/i.test(mime)) return "json";
  if (/xml|html/i.test(mime)) return "xml";
  return "text";
}

export interface HarImport {
  collection: CollectionFolder;
  warnings: string[];
}

/** Parse a HAR file. `name` (e.g. the file name) names the collection. */
export function fromHar(json: unknown, name = ""): HarImport {
  if (!isHar(json))
    throw new Error('This isn\'t a HAR file (expected "log.entries").');
  const entries = (json as Har).log.entries;
  const warnings: string[] = [];
  const skipped = { scheme: 0, socket: 0, method: new Set<string>(), bad: 0 };
  let filesSkipped = 0;
  let multipartDropped = 0;
  const folders = new Map<string, CollectionFolder>();

  for (const entry of entries) {
    const req = isObj(entry) && isObj(entry.request) ? entry.request : null;
    if (!req || typeof req.url !== "string" || !req.url) {
      skipped.bad++;
      continue;
    }
    let url: URL;
    try {
      url = new URL(req.url);
    } catch {
      skipped.bad++;
      continue;
    }
    if (
      url.protocol === "ws:" ||
      url.protocol === "wss:" ||
      entry._resourceType === "websocket" ||
      Array.isArray(entry._webSocketMessages)
    ) {
      skipped.socket++;
      continue;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      skipped.scheme++;
      continue;
    }
    const method = String(req.method ?? "GET").toUpperCase();
    if (!HTTP_METHODS.includes(method as HttpMethod)) {
      skipped.method.add(method);
      continue;
    }

    // Headers: drop pseudo and hop-by-hop ones, and repeats.
    const headers: KeyValue[] = [];
    const seen = new Set<string>();
    for (const h of Array.isArray(req.headers) ? req.headers : []) {
      if (!h?.name) continue;
      const lower = h.name.toLowerCase();
      if (lower.startsWith(":") || SKIP_HEADERS.has(lower)) continue;
      const value = String(h.value ?? "");
      const key = `${lower}\n${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      headers.push(row(h.name, value));
    }
    // Some tools list cookies only in "cookies", not as a Cookie header.
    const cookies = Array.isArray(req.cookies) ? req.cookies : [];
    if (cookies.length && !headers.some((h) => /^cookie$/i.test(h.key)))
      headers.push(
        row(
          "Cookie",
          cookies
            .filter((c) => c?.name)
            .map((c) => `${c.name}=${c.value ?? ""}`)
            .join("; "),
        ),
      );

    const body: BodyConfig = {
      mode: "none",
      raw: "",
      rawLanguage: "json",
      formData: [],
      urlencoded: [],
    };
    const post = isObj(req.postData) ? req.postData : undefined;
    let dropContentType = false;
    if (post && method !== "GET" && method !== "HEAD") {
      const mime = String(post.mimeType ?? "");
      const params = Array.isArray(post.params) ? post.params : [];
      const text = typeof post.text === "string" ? post.text : "";
      if (/multipart\/form-data/i.test(mime)) {
        // The boundary in Content-Type belongs to the original body.
        dropContentType = true;
        body.mode = "form-data";
        for (const p of params) {
          if (!p?.name) continue;
          if (p.fileName) filesSkipped++;
          else body.formData.push(row(p.name, String(p.value ?? "")));
        }
        if (!params.length && text) multipartDropped++;
      } else if (/x-www-form-urlencoded/i.test(mime)) {
        body.mode = "urlencoded";
        const fields = params.length
          ? params.map((p) => ({
              key: decode(String(p.name ?? "")),
              value: decode(String(p.value ?? "")),
            }))
          : text
              .split("&")
              .filter(Boolean)
              .map((pair) => {
                const eq = pair.indexOf("=");
                return eq === -1
                  ? { key: decode(pair), value: "" }
                  : {
                      key: decode(pair.slice(0, eq)),
                      value: decode(pair.slice(eq + 1)),
                    };
              });
        body.urlencoded = fields.map((f) => row(f.key, f.value));
      } else if (/graphql|json/i.test(mime) && parseGraphqlJson(text)) {
        body.mode = "graphql";
        body.graphql = parseGraphqlJson(text)!;
      } else if (text) {
        body.mode = "raw";
        body.raw = text;
        body.rawLanguage = languageFor(mime);
      }
    }

    const finalHeaders = dropContentType
      ? headers.filter((h) => !/^content-type$/i.test(h.key))
      : headers;
    const id = uid();
    const node: CollectionNode = {
      id,
      type: "request",
      request: {
        ...newRequest({
          name: `${method} ${url.pathname}`.slice(0, 80),
          method: method as HttpMethod,
          url: req.url,
          params: paramsFromUrl(req.url, []),
          headers: finalHeaders,
          body,
        }),
        savedId: id,
      },
    };
    let folder = folders.get(url.host);
    if (!folder) {
      folder = { id: uid(), type: "folder", name: url.host, children: [] };
      folders.set(url.host, folder);
    }
    folder.children.push(node);
  }

  if (skipped.scheme)
    warnings.push(
      `${skipped.scheme} request(s) with data:, blob: or other non-HTTP URLs were skipped.`,
    );
  if (skipped.socket)
    warnings.push(`${skipped.socket} WebSocket connection(s) were skipped.`);
  if (skipped.method.size)
    warnings.push(
      `Requests using ${[...skipped.method].join(", ")} were skipped, because those methods aren't supported.`,
    );
  if (skipped.bad)
    warnings.push(`${skipped.bad} entries had no usable URL and were skipped.`);
  if (filesSkipped)
    warnings.push(`${filesSkipped} file upload field(s) were left out.`);
  if (multipartDropped)
    warnings.push(
      `${multipartDropped} multipart body(ies) had no field list, so they were left out.`,
    );
  if (!entries.length) warnings.push("The HAR file has no requests in it.");

  const title = name.replace(/\.har$/i, "").trim();
  return {
    collection: {
      id: uid(),
      type: "folder",
      name: title || "HAR import",
      children: [...folders.values()],
    },
    warnings,
  };
}

// ---------- export ----------

const nameValues = (pairs: [string, string][]) =>
  pairs.map(([name, value]) => ({ name, value }));

/**
 * Turn history into a HAR 1.2 log, oldest first. Requests are resolved with
 * `vars`, which may differ per entry. History doesn't keep responses, so
 * only their status and timing are included.
 */
export function toHar(
  history: HistoryEntry[],
  vars: VariableMap | ((entry: HistoryEntry) => VariableMap) = {},
  version = "0.1.0",
): Har {
  const entries = [...history]
    .sort((a, b) => a.sentAt.localeCompare(b.sentAt))
    // HAR describes HTTP, so gRPC calls are left out.
    .filter((h) => h.request.kind !== "grpc")
    .map((h): HarEntry & Obj => {
      const r = buildProxyRequest(
        h.request,
        typeof vars === "function" ? vars(h) : vars,
      );
      let postData: HarRequest["postData"];
      if (r.body?.type === "text") {
        const ct =
          r.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1] ??
          "text/plain";
        postData = { mimeType: ct, text: r.body.text };
      } else if (r.body?.type === "urlencoded") {
        postData = {
          mimeType: "application/x-www-form-urlencoded",
          params: nameValues(r.body.fields),
          text: new URLSearchParams(r.body.fields).toString(),
        };
      } else if (r.body?.type === "form-data") {
        postData = {
          mimeType: "multipart/form-data",
          params: [
            ...nameValues(r.body.fields),
            ...(r.body.files ?? []).map((f) => ({
              name: f.name,
              fileName: f.filename,
              contentType: f.contentType,
            })),
          ],
        };
      } else if (r.body?.type === "binary") {
        // HAR has no field for a file body; name it in a comment.
        postData = {
          mimeType: r.body.file.contentType,
          text: "",
          comment: `File: ${r.body.file.filename}`,
        } as HarRequest["postData"];
      }
      const query = new URLSearchParams(splitUrl(r.url).query);
      const time = h.timeMs ?? 0;
      return {
        startedDateTime: h.sentAt,
        time,
        request: {
          method: r.method,
          url: r.url,
          httpVersion: "HTTP/1.1",
          cookies: [],
          headers: nameValues(r.headers),
          queryString: [...query.entries()].map(([name, value]) => ({
            name,
            value,
          })),
          ...(postData ? { postData } : {}),
          headersSize: -1,
          bodySize: postData?.text?.length ?? (postData ? -1 : 0),
        },
        response: {
          status: h.status ?? 0,
          statusText: "",
          httpVersion: "HTTP/1.1",
          cookies: [],
          headers: [],
          content: { size: -1, mimeType: "" },
          redirectURL: "",
          headersSize: -1,
          bodySize: -1,
          ...(h.error ? { _error: h.error } : {}),
        },
        cache: {},
        timings: h.timings
          ? {
              dns: h.timings.dnsMs,
              // HAR counts the TLS handshake as part of connecting.
              connect: h.timings.connectMs + h.timings.tlsMs,
              ssl: h.timings.tlsMs,
              send: 0,
              wait: h.timings.waitMs,
              receive: h.timings.downloadMs,
            }
          : { send: 0, wait: time, receive: 0 },
        ...(h.mocked
          ? { comment: "Answered by an Echoyard mock server." }
          : {}),
      };
    });
  return {
    log: {
      version: "1.2",
      creator: { name: "Echoyard", version },
      comment:
        "Exported from Echoyard history. Variables were resolved with the active environment. History doesn't keep responses, so only their status and timing are included; response headers and bodies are left out.",
      entries,
    },
  };
}

/** e.g. echoyard-history-2026-12-10.har */
export const harFilename = (now = new Date()) =>
  `echoyard-history-${now.toISOString().slice(0, 10)}.har`;
