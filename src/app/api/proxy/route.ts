import { fetch as undiciFetch } from "undici";
import { createConnections, SettingsError } from "@/lib/connections";
import { changesConnections } from "@/lib/networkSettings";
import { loadSettings } from "@/lib/settingsStore";
import {
  DEFAULT_MAX_RESPONSE_BYTES,
  DEFAULT_TIMEOUT_MS,
  MAX_TIMEOUT_MS,
} from "@/lib/timeout";
import {
  cookieHeaderFor,
  mergeCookies,
  parseSetCookie,
  type JarCookie,
} from "@/lib/cookies";
import {
  awsHeaders,
  awsUrl,
  digestHeader,
  parseDigestChallenge,
} from "@/lib/serverAuth";
import {
  HTTP_METHODS,
  type HttpMethod,
  type ProxyError,
  type ProxyRequest,
  type ProxyResponse,
  type RedirectHop,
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

// Headers that carry credentials, always dropped when a redirect goes to
// another origin. The request can name more (e.g. an API key header).
const CREDENTIAL_HEADERS = ["authorization", "cookie"];

export const MAX_REDIRECTS = 10;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

function fail(error: string, started: number, status = 400) {
  const body: ProxyError = {
    ok: false,
    error,
    timeMs: Math.round(performance.now() - started),
  };
  return Response.json(body, { status });
}

function responseCookies(res: Response): ResponseCookie[] {
  return res.headers
    .getSetCookie()
    .map(parseSetCookie)
    .filter((c): c is ResponseCookie => c !== null);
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

type Caused = Error & { code?: unknown; cause?: Caused };

/** Why fetching or reading failed, in words. */
function failureReason(err: unknown, timeoutMs: number): string {
  const e = err as Caused;
  if (e.name === "TimeoutError")
    return `Request timed out after ${timeoutMs} ms`;
  if (e.name === "AbortError") return "Request cancelled";
  // The innermost cause says the most; a proxy's refusal is several down.
  let cause = e;
  while (cause.cause) cause = cause.cause;
  if (/Proxy.*\b407\b/.test(cause.message))
    return "The proxy asked for a login (407). Check its username and password in the network settings.";
  return cause !== e && typeof cause.code === "string"
    ? `${cause.code}: ${cause.message}`
    : e.message;
}

/** The size limit: ECHOYARD_MAX_RESPONSE_MB, else the default. */
function maxResponseBytes(): number {
  const mb = Number(process.env.ECHOYARD_MAX_RESPONSE_MB);
  return Number.isFinite(mb) && mb > 0
    ? Math.floor(mb * 1024 * 1024)
    : DEFAULT_MAX_RESPONSE_BYTES;
}

function contentLength(res: Response): number | undefined {
  const n = Number(res.headers.get("content-length"));
  return Number.isSafeInteger(n) && n > 0 ? n : undefined;
}

/**
 * Read the body, stopping at `limit` bytes so a huge response can't use up
 * the server's memory. The rest of the stream is cancelled.
 */
export async function readLimited(
  res: Response,
  limit: number,
): Promise<{ bytes: Uint8Array; truncated: boolean }> {
  if (!res.body) return { bytes: new Uint8Array(0), truncated: false };
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let truncated = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.byteLength > limit) {
      chunks.push(value.subarray(0, limit - size));
      size = limit;
      truncated = true;
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
    size += value.byteLength;
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  return { bytes, truncated };
}

export async function POST(request: Request) {
  const cleanup: (() => void)[] = [];
  try {
    return await forward(request, cleanup);
  } finally {
    // The response has been read by now.
    for (const done of cleanup) done();
  }
}

async function forward(request: Request, cleanup: (() => void)[]) {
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
    return fail(
      /^wss?:$/.test(target.protocol)
        ? "For ws:// and wss:// URLs, set the method to WebSocket."
        : "Only http:// and https:// URLs are supported.",
      started,
    );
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
        for (const f of input.body.files ?? []) {
          if (typeof f.base64 !== "string")
            return fail(`The file "${f.filename}" was not sent.`, started);
          fd.append(
            f.name,
            new Blob([Buffer.from(f.base64, "base64")], {
              type: f.contentType,
            }),
            f.filename,
          );
        }
        body = fd;
        // Let fetch set the multipart boundary.
        headers.delete("content-type");
        break;
      }
      case "binary":
        if (typeof input.body.file?.base64 !== "string")
          return fail("The body's file was not sent.", started);
        body = Buffer.from(input.body.file.base64, "base64");
        break;
    }
  }

  const auth = input.auth;
  if (auth?.type === "awsv4" && !auth.service?.trim())
    return fail(
      "AWS Signature auth needs a service name, such as s3 or execute-api.",
      started,
    );
  let settings;
  try {
    settings = await loadSettings();
  } catch (err) {
    return fail((err as Error).message, started, 500);
  }
  const insecureOrigin = input.insecure === true ? target.origin : undefined;
  const connections = createConnections(settings, insecureOrigin);
  cleanup.push(connections.close);
  const custom = changesConnections(settings) || !!insecureOrigin;

  // A signature covers the body's bytes, so encode it now (a form-data body
  // gets its boundary here) and send exactly that. undici's own fetch, used
  // with a proxy or certificates, needs the bytes too.
  let bytes = new Uint8Array();
  if ((auth?.type === "awsv4" || custom) && body !== undefined) {
    const encoded = new Request(target, { method: "POST", headers, body });
    bytes = new Uint8Array(await encoded.arrayBuffer());
    const type = encoded.headers.get("content-type");
    if (type) headers.set("content-type", type);
    body = bytes;
  }

  const timeoutMs = Math.min(
    Math.max(input.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1),
    MAX_TIMEOUT_MS,
  );

  const credentialHeaders = [
    ...CREDENTIAL_HEADERS,
    ...(Array.isArray(input.credentialHeaders)
      ? input.credentialHeaders.filter((h) => typeof h === "string" && h)
      : []),
  ];
  const follow = input.followRedirects !== false;
  // Stop on the timeout, or when the browser goes away (the user pressed
  // Cancel), so the upstream request isn't left running.
  const signal = AbortSignal.any([
    AbortSignal.timeout(timeoutMs),
    request.signal,
  ]);
  // The user's own Cookie header; cookies set during redirects are added to it.
  // It's dropped once a redirect leaves the original origin.
  let userCookie = headers.get("cookie");
  const jar: JarCookie[] = [];
  const redirects: RedirectHop[] = [];
  let url = target;
  let method: HttpMethod = input.method;

  const sendStarted = performance.now();
  let upstream: Response;
  // Cleared once a redirect leaves the original origin.
  let authHere = auth;
  const challengeCookies: ResponseCookie[] = [];
  const send = async (sent: Headers): Promise<Response> => {
    const dispatcher = await connections.dispatcherFor(url);
    const init = { method, body, redirect: "manual", signal } as const;
    if (!dispatcher)
      return fetch(url, { ...init, headers: sent, cache: "no-store" });
    // Node's fetch can't take another copy of undici's dispatcher.
    return (await undiciFetch(url, {
      ...init,
      body: body as Uint8Array | string | undefined,
      headers: [...sent],
      dispatcher,
    })) as unknown as Response;
  };

  /** Send the current request with its auth applied. */
  const sendWithAuth = async (): Promise<Response> => {
    if (authHere?.type === "awsv4") {
      url = awsUrl(url);
      const sent = new Headers(headers);
      // A redirect may have dropped the body.
      const payload = body === undefined ? new Uint8Array() : bytes;
      for (const [k, v] of awsHeaders(authHere, method, url, sent, payload))
        sent.set(k, v);
      return send(sent);
    }
    let res = await send(headers);
    // Answer a Digest challenge; once more if only the nonce had expired.
    for (let tries = 0; authHere?.type === "digest" && tries < 2; tries++) {
      if (res.status !== 401) break;
      const challenge = parseDigestChallenge(
        res.headers.get("www-authenticate") ?? "",
      );
      if (!challenge || (tries > 0 && challenge.stale !== "true")) break;
      const sent = new Headers(headers);
      sent.set("authorization", digestHeader(authHere, challenge, method, url));
      // Some servers tie the nonce to a cookie set with the challenge.
      for (const cookie of responseCookies(res)) {
        challengeCookies.push(cookie);
        jar.push({ cookie, host: url.hostname });
      }
      const cookie = mergeCookies(userCookie, cookieHeaderFor(url, jar));
      if (cookie) sent.set("cookie", cookie);
      await res.body?.cancel();
      res = await send(sent);
    }
    return res;
  };

  // Follow redirects by hand (like fetch's "follow") so the cookies and status
  // of each 3xx response aren't lost.
  for (;;) {
    try {
      upstream = await sendWithAuth();
    } catch (err) {
      if (err instanceof SettingsError) return fail(err.message, sendStarted);
      return fail(
        `Could not reach ${url.host}${connections.via(url)}. ${failureReason(err, timeoutMs)}`,
        sendStarted,
        502,
      );
    }

    const location = upstream.headers.get("location");
    if (!follow || !REDIRECT_STATUSES.has(upstream.status) || !location) break;

    let next: URL;
    try {
      next = new URL(location, url);
    } catch {
      break; // show the 3xx response with its unusable Location
    }
    if (next.protocol !== "http:" && next.protocol !== "https:") break;
    if (redirects.length >= MAX_REDIRECTS) {
      await upstream.body?.cancel();
      return fail(
        `Too many redirects (more than ${MAX_REDIRECTS}). Turn off "Follow redirects" to see them one by one.`,
        sendStarted,
        502,
      );
    }

    const cookies = responseCookies(upstream);
    await upstream.body?.cancel();
    redirects.push({
      status: upstream.status,
      statusText: upstream.statusText,
      url: url.href,
      location: next.href,
      cookies,
    });
    for (const cookie of cookies) jar.push({ cookie, host: url.hostname });

    // Same rules as browsers: 303 (and 301/302 after a POST) become a GET
    // without a body; 307/308 repeat the request as is.
    if (
      (upstream.status === 303 && method !== "HEAD") ||
      ((upstream.status === 301 || upstream.status === 302) &&
        method === "POST")
    ) {
      method = "GET";
      body = undefined;
      headers.delete("content-type");
    }
    // Don't leak credentials to another origin (curl does the same).
    if (next.origin !== url.origin) {
      for (const name of credentialHeaders) {
        try {
          headers.delete(name);
        } catch {
          // Not a valid header name, so it was never sent.
        }
      }
      userCookie = null;
      authHere = undefined;
    }

    const fromJar = cookieHeaderFor(next, jar);
    const cookie = mergeCookies(userCookie, fromJar);
    if (cookie) headers.set("cookie", cookie);
    else headers.delete("cookie");

    url = next;
  }

  const limitBytes = maxResponseBytes();
  let read: { bytes: Uint8Array; truncated: boolean };
  try {
    read = await readLimited(upstream, limitBytes);
  } catch (err) {
    return fail(
      `Could not read the response from ${url.host}. ${failureReason(err, timeoutMs)}`,
      sendStarted,
      502,
    );
  }
  const buf = read.bytes;
  const timeMs = Math.round(performance.now() - sendStarted);

  const contentType = upstream.headers.get("content-type") ?? "";
  const textual = isTextual(contentType);

  // Cookies from every hop, oldest first, so a login 302's session shows up.
  const cookies = [
    ...challengeCookies,
    ...redirects.flatMap((r) => r.cookies),
    ...responseCookies(upstream),
  ];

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
    ...(read.truncated
      ? {
          truncated: { limitBytes, contentLength: contentLength(upstream) },
        }
      : {}),
    timeMs,
    url: url.href,
    ...(redirects.length ? { redirects } : {}),
    ...(url.origin === insecureOrigin ? { insecure: true } : {}),
  };

  return Response.json(result);
}
