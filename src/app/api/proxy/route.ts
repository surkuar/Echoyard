import { parseSetCookie } from "@/lib/cookies";
import {
  HTTP_METHODS,
  type ProxyError,
  type ProxyRequest,
  type ProxyResponse,
  type ResponseCookie,
} from "@/lib/types";

/**
 * CORS proxy / execution engine.
 *
 * The browser POSTs a ProxyRequest describing the real request. This handler
 * performs it server-side (so browser CORS rules don't apply) and returns the
 * status, headers, cookies, body, timing and size as JSON.
 *
 * Note: this is meant for local use. Exposed publicly, it would let anyone
 * make requests from your server (SSRF), so add auth or an allowlist before
 * deploying it.
 */

// Headers that must not be forwarded: they describe the hop between the
// browser and this proxy, not the request to the target.
const HOP_BY_HOP = new Set([
  "host",
  "connection",
  "content-length",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_TIMEOUT_MS = 120_000;

function fail(error: string, started: number, status = 400) {
  const body: ProxyError = {
    ok: false,
    error,
    timeMs: Math.round(performance.now() - started),
  };
  return Response.json(body, { status });
}

function isTextual(contentType: string): boolean {
  const ct = contentType.toLowerCase();
  return (
    ct === "" ||
    ct.startsWith("text/") ||
    ct.includes("json") ||
    ct.includes("xml") ||
    ct.includes("javascript") ||
    ct.includes("x-www-form-urlencoded") ||
    ct.includes("graphql") ||
    ct.includes("yaml")
  );
}

export async function POST(request: Request) {
  const started = performance.now();

  let input: ProxyRequest;
  try {
    input = (await request.json()) as ProxyRequest;
  } catch {
    return fail("Proxy expected a JSON body.", started);
  }

  if (!HTTP_METHODS.includes(input.method)) {
    return fail(`Unsupported method: ${String(input.method)}`, started);
  }

  let target: URL;
  try {
    target = new URL(input.url);
  } catch {
    return fail(`Invalid URL: ${input.url || "(empty)"}`, started);
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") {
    return fail("Only http:// and https:// URLs are supported.", started);
  }

  const headers = new Headers();
  for (const [k, v] of input.headers ?? []) {
    if (!k || HOP_BY_HOP.has(k.toLowerCase())) continue;
    try {
      headers.append(k, v);
    } catch {
      return fail(`Invalid header: ${k}`, started);
    }
  }

  let body: BodyInit | undefined;
  const canHaveBody = input.method !== "GET" && input.method !== "HEAD";
  if (canHaveBody && input.body) {
    switch (input.body.type) {
      case "text":
        body = input.body.text;
        break;
      case "urlencoded":
        body = new URLSearchParams(input.body.fields);
        break;
      case "form-data": {
        const fd = new FormData();
        for (const [k, v] of input.body.fields) fd.append(k, v);
        body = fd;
        // Let fetch set the multipart boundary.
        headers.delete("content-type");
        break;
      }
    }
  }

  const timeoutMs = Math.min(
    Math.max(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1),
    MAX_TIMEOUT_MS,
  );

  const sendStarted = performance.now();
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: input.method,
      headers,
      body,
      redirect: "follow",
      cache: "no-store",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (err) {
    const e = err as Error & { cause?: { code?: string; message?: string } };
    const reason =
      e.name === "TimeoutError"
        ? `Request timed out after ${timeoutMs} ms`
        : e.cause?.code
          ? `${e.cause.code}: ${e.cause.message ?? e.message}`
          : e.message;
    return fail(`Could not reach ${target.host}. ${reason}`, sendStarted, 502);
  }

  const buf = new Uint8Array(await upstream.arrayBuffer());
  const timeMs = Math.round(performance.now() - sendStarted);

  const contentType = upstream.headers.get("content-type") ?? "";
  const textual = isTextual(contentType);

  const cookies: ResponseCookie[] = upstream.headers
    .getSetCookie()
    .map(parseSetCookie)
    .filter((c): c is ResponseCookie => c !== null);

  const result: ProxyResponse = {
    ok: true,
    status: upstream.status,
    statusText: upstream.statusText,
    headers: [...upstream.headers.entries()],
    cookies,
    body: textual
      ? new TextDecoder().decode(buf)
      : Buffer.from(buf).toString("base64"),
    bodyEncoding: textual ? "utf8" : "base64",
    contentType,
    sizeBytes: buf.byteLength,
    timeMs,
    url: upstream.url,
  };

  return Response.json(result);
}
