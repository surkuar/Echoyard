import { emptyGraphql, graphqlRequestBody } from "./graphql";
import type {
  FileRef,
  KeyValue,
  ProxyFile,
  ProxyRequest,
  RequestDraft,
} from "./types";
import { interpolateUrl, withDefaultScheme } from "./url";
import { interpolate, interpolateRows, type VariableMap } from "./variables";

const proxyFile = (name: string, f: FileRef): ProxyFile => ({
  name,
  filename: f.name,
  contentType: f.type || "application/octet-stream",
  fileId: f.id,
});

const enabledPairs = (rows: KeyValue[]): [string, string][] =>
  rows.filter((r) => r.enabled && r.key).map((r) => [r.key, r.value]);

const hasHeader = (headers: [string, string][], name: string) =>
  headers.some(([k]) => k.toLowerCase() === name.toLowerCase());

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * Turn the editable draft into the wire format the proxy expects: resolve
 * {{variables}}, apply auth, and pick a body encoding.
 */
export function buildProxyRequest(
  draft: RequestDraft,
  vars: VariableMap = {},
): ProxyRequest {
  const I = (s: string) => interpolate(s, vars);

  const headers = enabledPairs(interpolateRows(draft.headers, vars));
  // The URL is the source of truth for query params (the Params tab keeps it
  // in sync), so only auth may add to it here. Variable values are encoded
  // for where they appear in the URL.
  let url = interpolateUrl(draft.url.trim(), vars);

  // Auth
  const auth = draft.auth;
  const credentialHeaders: string[] = [];
  // Digest, AWS, OAuth 1.0 and NTLM need the final request (or connection),
  // so the proxy applies them.
  let proxyAuth: ProxyRequest["auth"];
  if (
    auth.type === "digest" ||
    auth.type === "awsv4" ||
    auth.type === "oauth1" ||
    auth.type === "ntlm"
  ) {
    if (!hasHeader(headers, "authorization")) {
      if (auth.type === "digest" && (auth.username || auth.password))
        proxyAuth = {
          type: "digest",
          username: I(auth.username),
          password: I(auth.password),
        };
      if (auth.type === "awsv4" && auth.accessKey && auth.secretKey)
        proxyAuth = {
          type: "awsv4",
          accessKey: I(auth.accessKey),
          secretKey: I(auth.secretKey),
          sessionToken: I(auth.sessionToken),
          region: I(auth.region),
          service: I(auth.service),
        };
      if (auth.type === "oauth1" && auth.consumerKey)
        proxyAuth = {
          type: "oauth1",
          consumerKey: I(auth.consumerKey),
          consumerSecret: I(auth.consumerSecret),
          token: I(auth.token),
          tokenSecret: I(auth.tokenSecret),
          signatureMethod: auth.signatureMethod,
          callback: I(auth.callback),
          verifier: I(auth.verifier),
          realm: I(auth.realm),
          addTo: auth.addTo,
        };
      if (auth.type === "ntlm" && auth.username)
        proxyAuth = {
          type: "ntlm",
          username: I(auth.username),
          password: I(auth.password),
          domain: I(auth.domain),
          workstation: I(auth.workstation),
        };
    }
  } else if (
    auth.type === "bearer" &&
    auth.token &&
    !hasHeader(headers, "authorization")
  ) {
    headers.push(["Authorization", `Bearer ${I(auth.token)}`]);
  } else if (auth.type === "basic" && !hasHeader(headers, "authorization")) {
    if (auth.username || auth.password) {
      headers.push([
        "Authorization",
        `Basic ${base64(`${I(auth.username)}:${I(auth.password)}`)}`,
      ]);
    }
  } else if (auth.type === "apikey" && auth.key) {
    const [key, value] = [I(auth.key), I(auth.value)];
    if (auth.addTo === "header") {
      headers.push([key, value]);
      credentialHeaders.push(key);
    } else {
      const enc = (s: string) => encodeURIComponent(s);
      const hash = url.indexOf("#");
      const [path, frag] =
        hash === -1 ? [url, ""] : [url.slice(0, hash), url.slice(hash)];
      url = `${path}${path.includes("?") ? "&" : "?"}${enc(key)}=${enc(value)}${frag}`;
    }
  }

  // Body. GET and HEAD never send one, so they get no body and no automatic
  // Content-Type either.
  let body: ProxyRequest["body"];
  const b = draft.body;
  const canHaveBody = draft.method !== "GET" && draft.method !== "HEAD";
  if (canHaveBody && b.mode === "raw") {
    body = { type: "text", text: I(b.raw) };
    if (!hasHeader(headers, "content-type")) {
      const ct = {
        json: "application/json",
        xml: "application/xml",
        text: "text/plain",
      }[b.rawLanguage];
      headers.push(["Content-Type", ct]);
    }
  } else if (canHaveBody && b.mode === "graphql") {
    body = {
      type: "text",
      text: graphqlRequestBody(b.graphql ?? emptyGraphql(), I),
    };
    if (!hasHeader(headers, "content-type"))
      headers.push(["Content-Type", "application/json"]);
  } else if (canHaveBody && b.mode === "urlencoded") {
    body = {
      type: "urlencoded",
      fields: enabledPairs(interpolateRows(b.urlencoded, vars)),
    };
  } else if (canHaveBody && b.mode === "form-data") {
    const isFile = (r: KeyValue) => r.type === "file";
    const files = b.formData
      .filter((r) => isFile(r) && r.enabled && r.key && r.file)
      .map((r) => proxyFile(I(r.key), r.file!));
    body = {
      type: "form-data",
      fields: enabledPairs(
        interpolateRows(
          b.formData.filter((r) => !isFile(r)),
          vars,
        ),
      ),
      ...(files.length ? { files } : {}),
    };
  } else if (canHaveBody && b.mode === "binary" && b.binary) {
    body = { type: "binary", file: proxyFile("", b.binary) };
    if (!hasHeader(headers, "content-type"))
      headers.push([
        "Content-Type",
        b.binary.type || "application/octet-stream",
      ]);
  }

  url = withDefaultScheme(url);

  return {
    method: draft.method,
    url,
    headers,
    body,
    ...(draft.followRedirects === false ? { followRedirects: false } : {}),
    ...(draft.skipTlsVerify ? { insecure: true } : {}),
    ...(draft.timeoutMs ? { timeoutMs: draft.timeoutMs } : {}),
    ...(credentialHeaders.length ? { credentialHeaders } : {}),
    ...(proxyAuth ? { auth: proxyAuth } : {}),
  };
}
