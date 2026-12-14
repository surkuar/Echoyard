/**
 * Digest and AWS Signature v4 (#53). Server only: the proxy signs the request
 * it is about to send, since both depend on what goes over the wire.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";
import type { AwsAuth, DigestAuth } from "./types";

// ---------- Digest (RFC 7616) ----------

export type DigestChallenge = Record<string, string>;

const DIGEST_ALGORITHMS: Record<string, string> = {
  MD5: "md5",
  "MD5-SESS": "md5",
  "SHA-256": "sha256",
  "SHA-256-SESS": "sha256",
};

/** Whether this challenge is one we can answer. */
function supported(c: DigestChallenge): boolean {
  const qop = c.qop?.split(",").map((q) => q.trim().toLowerCase());
  return (
    !!c.nonce &&
    (c.algorithm ?? "MD5").toUpperCase() in DIGEST_ALGORITHMS &&
    (!qop || qop.includes("auth"))
  );
}

/**
 * The Digest challenge to answer from a WWW-Authenticate header, which may
 * hold several (of other schemes too). SHA-256 is preferred over MD5.
 */
export function parseDigestChallenge(header: string): DigestChallenge | null {
  // A name, then optionally "=" and a quoted or bare value. A name without
  // "=" starts a new challenge.
  const token = /([\w!#$%&'*+.^`|~-]+)(\s*=\s*("(?:[^"\\]|\\.)*"|[^\s,]*))?/g;
  const challenges: DigestChallenge[] = [];
  let current: DigestChallenge | null = null;
  for (const [, name, assigned, value] of header.matchAll(token)) {
    if (assigned === undefined) {
      current = name.toLowerCase() === "digest" ? {} : null;
      if (current) challenges.push(current);
    } else if (current) {
      current[name.toLowerCase()] = value.startsWith('"')
        ? value.slice(1, -1).replace(/\\(.)/g, "$1")
        : value;
    }
  }
  const usable = challenges.filter(supported);
  return (
    usable.find((c) => c.algorithm?.toUpperCase().startsWith("SHA-256")) ??
    usable[0] ??
    null
  );
}

const quoted = (s: string) => `"${s.replace(/[\\"]/g, "\\$&")}"`;

/** The Authorization header answering `challenge` for one request. */
export function digestHeader(
  auth: DigestAuth,
  challenge: DigestChallenge,
  method: string,
  url: URL,
  cnonce = randomBytes(16).toString("hex"),
): string {
  const algorithm = challenge.algorithm ?? "MD5";
  const name = DIGEST_ALGORITHMS[algorithm.toUpperCase()];
  const hash = (s: string) => createHash(name).update(s).digest("hex");
  const { realm = "", nonce, opaque } = challenge;
  const uri = url.pathname + url.search;
  const qop = challenge.qop ? "auth" : undefined;
  const nc = "00000001";

  let ha1 = hash(`${auth.username}:${realm}:${auth.password}`);
  if (algorithm.toUpperCase().endsWith("-SESS"))
    ha1 = hash(`${ha1}:${nonce}:${cnonce}`);
  const ha2 = hash(`${method}:${uri}`);
  const response = qop
    ? hash(`${ha1}:${nonce}:${nc}:${cnonce}:${qop}:${ha2}`)
    : hash(`${ha1}:${nonce}:${ha2}`);

  // Header values are Latin-1, so other names use the extended form.
  const username = /^[\x20-\x7e]*$/.test(auth.username)
    ? `username=${quoted(auth.username)}`
    : `username*=UTF-8''${encodeURIComponent(auth.username)}`;
  return [
    `Digest ${username}`,
    `realm=${quoted(realm)}`,
    `nonce=${quoted(nonce)}`,
    `uri=${quoted(uri)}`,
    `algorithm=${algorithm}`,
    `response="${response}"`,
    ...(opaque === undefined ? [] : [`opaque=${quoted(opaque)}`]),
    ...(qop ? [`qop=${qop}`, `nc=${nc}`, `cnonce="${cnonce}"`] : []),
  ].join(", ");
}

// ---------- AWS Signature Version 4 ----------

/** Percent-encode everything but A-Z a-z 0-9 - _ . ~ */
const encode = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

function decode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function queryPairs(url: URL): [string, string][] {
  return url.search
    .slice(1)
    .split("&")
    .filter(Boolean)
    .map((part) => {
      const at = part.indexOf("=");
      const [k, v] =
        at === -1 ? [part, ""] : [part.slice(0, at), part.slice(at + 1)];
      const clean = (s: string) => encode(decode(s.replace(/\+/g, " ")));
      return [clean(k), clean(v)];
    });
}

/**
 * The URL to send, with its path and query encoded the one way AWS expects,
 * so that what is signed is what arrives.
 */
export function awsUrl(url: URL): URL {
  const out = new URL(url);
  out.pathname = url.pathname
    .split("/")
    .map((s) => encode(decode(s)))
    .join("/");
  out.search = queryPairs(url)
    .map(([k, v]) => `${k}=${v}`)
    .join("&");
  return out;
}

const sha256 = (data: string | Uint8Array) =>
  createHash("sha256").update(data).digest("hex");
const hmac = (key: string | Buffer, data: string) =>
  createHmac("sha256", key).update(data).digest();

/**
 * The headers that sign a request to `url` (as returned by awsUrl): Host,
 * Content-Type and the x-amz- headers are covered.
 */
export function awsHeaders(
  auth: AwsAuth,
  method: string,
  url: URL,
  headers: Headers,
  body: Uint8Array,
  now = new Date(),
): [string, string][] {
  const service = auth.service.trim().toLowerCase();
  const region = auth.region.trim() || "us-east-1";
  const s3 = service === "s3";
  const time = now.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const date = time.slice(0, 8);
  const payload = headers.get("x-amz-content-sha256") ?? sha256(body);

  const added: [string, string][] = [["x-amz-date", time]];
  if (s3) added.push(["x-amz-content-sha256", payload]);
  if (auth.sessionToken)
    added.push(["x-amz-security-token", auth.sessionToken]);

  const signed = new Map<string, string>([["host", url.host]]);
  for (const [name, value] of [...headers, ...added]) {
    if (name === "content-type" || name.startsWith("x-amz-"))
      signed.set(name, value.trim().replace(/\s+/g, " "));
  }
  const names = [...signed.keys()].sort();

  // S3 signs the path as sent; other services encode it once more.
  const path = s3
    ? url.pathname
    : url.pathname.split("/").map(encode).join("/");
  const byCode = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const query = queryPairs(url)
    .sort((a, b) => byCode(a[0], b[0]) || byCode(a[1], b[1]))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  const canonical = [
    method,
    path,
    query,
    ...names.map((n) => `${n}:${signed.get(n)}`),
    "",
    names.join(";"),
    payload,
  ].join("\n");
  const scope = `${date}/${region}/${service}/aws4_request`;
  const toSign = ["AWS4-HMAC-SHA256", time, scope, sha256(canonical)].join(
    "\n",
  );
  const key = [date, region, service, "aws4_request"].reduce<string | Buffer>(
    hmac,
    `AWS4${auth.secretKey}`,
  );
  const signature = hmac(key, toSign).toString("hex");

  return [
    ...added,
    [
      "authorization",
      `AWS4-HMAC-SHA256 Credential=${auth.accessKey}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}`,
    ],
  ];
}
