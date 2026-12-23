/**
 * OAuth 1.0 signing and the NTLM handshake (#142). Server only, like Digest
 * and AWS in serverAuth.ts: both depend on the request as it goes out.
 */
import { createHmac, randomBytes } from "node:crypto";
import type { NtlmAuth, OAuth1Auth } from "./types";

// ---------- OAuth 1.0 (RFC 5849) ----------

/** RFC 3986 percent-encoding: everything but A-Z a-z 0-9 - . _ ~ */
export const oauthEncode = (s: string) =>
  encodeURIComponent(s).replace(
    /[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );

function decode(s: string): string {
  try {
    return decodeURIComponent(s.replace(/\+/g, " "));
  } catch {
    return s;
  }
}

/** The name/value pairs of a query string or form body, decoded. */
export function formPairs(text: string): [string, string][] {
  return text
    .split("&")
    .filter(Boolean)
    .map((part) => {
      const at = part.indexOf("=");
      return at === -1
        ? [decode(part), ""]
        : [decode(part.slice(0, at)), decode(part.slice(at + 1))];
    });
}

export interface OAuth1Signed {
  /** The Authorization header, when the parameters go there. */
  header?: string;
  /** The URL to send: with the oauth_* parameters when they go in the query. */
  url: URL;
}

/**
 * Sign a request with OAuth 1.0. `formFields` are the body's fields when it
 * is application/x-www-form-urlencoded, which the signature covers.
 */
export function oauth1Sign(
  auth: OAuth1Auth,
  method: string,
  url: URL,
  formFields: [string, string][] = [],
  nonce = randomBytes(16).toString("hex"),
  timestamp = String(Math.floor(Date.now() / 1000)),
): OAuth1Signed {
  const oauth: [string, string][] = [
    ["oauth_consumer_key", auth.consumerKey],
    ["oauth_nonce", nonce],
    ["oauth_signature_method", auth.signatureMethod],
    ["oauth_timestamp", timestamp],
    ...(auth.token ? [["oauth_token", auth.token] as [string, string]] : []),
    ["oauth_version", "1.0"],
    ...(auth.callback
      ? [["oauth_callback", auth.callback] as [string, string]]
      : []),
    ...(auth.verifier
      ? [["oauth_verifier", auth.verifier] as [string, string]]
      : []),
  ];

  const key = `${oauthEncode(auth.consumerSecret)}&${oauthEncode(auth.tokenSecret)}`;
  let signature: string;
  if (auth.signatureMethod === "PLAINTEXT") {
    signature = key;
  } else {
    const base = new URL(url);
    base.search = "";
    base.hash = "";
    const params = [...formPairs(url.search.slice(1)), ...formFields, ...oauth]
      .map(([k, v]) => [oauthEncode(k), oauthEncode(v)])
      .sort(([a, x], [b, y]) =>
        a < b ? -1 : a > b ? 1 : x < y ? -1 : x > y ? 1 : 0,
      )
      .map(([k, v]) => `${k}=${v}`)
      .join("&");
    // URL lower-cases the scheme and host and drops a default port.
    const baseString = [
      method.toUpperCase(),
      oauthEncode(`${base.protocol}//${base.host}${base.pathname}`),
      oauthEncode(params),
    ].join("&");
    const hash = auth.signatureMethod === "HMAC-SHA256" ? "sha256" : "sha1";
    signature = createHmac(hash, key).update(baseString).digest("base64");
  }
  oauth.push(["oauth_signature", signature]);

  if (auth.addTo === "query") {
    const out = new URL(url);
    const extra = oauth.map(([k, v]) => `${k}=${oauthEncode(v)}`).join("&");
    out.search = out.search ? `${out.search}&${extra}` : `?${extra}`;
    return { url: out };
  }
  const realm = auth.realm ? [`realm="${oauthEncode(auth.realm)}"`] : [];
  return {
    url,
    header:
      "OAuth " +
      [...realm, ...oauth.map(([k, v]) => `${k}="${oauthEncode(v)}"`)].join(
        ", ",
      ),
  };
}

// ---------- NTLM (MS-NLMP, NTLMv2 only) ----------

/** MD4 (RFC 1320). Node's OpenSSL 3 leaves it out by default. */
export function md4(input: Uint8Array): Buffer {
  const len = input.length;
  const blocks = ((len + 8) >>> 6) + 1;
  const words = new Uint32Array(blocks * 16);
  for (let i = 0; i < len; i++) words[i >> 2] |= input[i] << ((i % 4) * 8);
  words[len >> 2] |= 0x80 << ((len % 4) * 8);
  words[blocks * 16 - 2] = (len * 8) >>> 0;
  words[blocks * 16 - 1] = Math.floor((len * 8) / 0x100000000);

  const rotl = (x: number, n: number) => (x << n) | (x >>> (32 - n));
  let [a, b, c, d] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
  for (let i = 0; i < words.length; i += 16) {
    const x = words.subarray(i, i + 16);
    const [aa, bb, cc, dd] = [a, b, c, d];
    const f = (x: number, y: number, z: number) => (x & y) | (~x & z);
    const g = (x: number, y: number, z: number) => (x & y) | (x & z) | (y & z);
    const h = (x: number, y: number, z: number) => x ^ y ^ z;
    for (const k of [0, 4, 8, 12]) {
      a = rotl((a + f(b, c, d) + x[k]) | 0, 3);
      d = rotl((d + f(a, b, c) + x[k + 1]) | 0, 7);
      c = rotl((c + f(d, a, b) + x[k + 2]) | 0, 11);
      b = rotl((b + f(c, d, a) + x[k + 3]) | 0, 19);
    }
    for (const k of [0, 1, 2, 3]) {
      a = rotl((a + g(b, c, d) + x[k] + 0x5a827999) | 0, 3);
      d = rotl((d + g(a, b, c) + x[k + 4] + 0x5a827999) | 0, 5);
      c = rotl((c + g(d, a, b) + x[k + 8] + 0x5a827999) | 0, 9);
      b = rotl((b + g(c, d, a) + x[k + 12] + 0x5a827999) | 0, 13);
    }
    for (const k of [0, 2, 1, 3]) {
      a = rotl((a + h(b, c, d) + x[k] + 0x6ed9eba1) | 0, 3);
      d = rotl((d + h(a, b, c) + x[k + 8] + 0x6ed9eba1) | 0, 9);
      c = rotl((c + h(d, a, b) + x[k + 4] + 0x6ed9eba1) | 0, 11);
      b = rotl((b + h(c, d, a) + x[k + 12] + 0x6ed9eba1) | 0, 15);
    }
    a = (a + aa) | 0;
    b = (b + bb) | 0;
    c = (c + cc) | 0;
    d = (d + dd) | 0;
  }
  const out = Buffer.alloc(16);
  [a, b, c, d].forEach((v, i) => out.writeInt32LE(v, i * 4));
  return out;
}

const utf16 = (s: string) => Buffer.from(s, "utf16le");
const hmacMd5 = (key: Uint8Array, ...data: Uint8Array[]) => {
  const h = createHmac("md5", key);
  for (const d of data) h.update(d);
  return h.digest();
};

/** NTOWFv2: the key both NTLMv2 responses are made with. */
export function ntowfv2(user: string, password: string, domain: string) {
  return hmacMd5(md4(utf16(password)), utf16(user.toUpperCase() + domain));
}

const SIGNATURE = Buffer.from("NTLMSSP\0", "latin1");
const NEGOTIATE_UNICODE = 0x1;
const REQUEST_TARGET = 0x4;
const NEGOTIATE_NTLM = 0x200;
const NEGOTIATE_ALWAYS_SIGN = 0x8000;
const NEGOTIATE_EXTENDED_SESSIONSECURITY = 0x80000;
const NEGOTIATE_TARGET_INFO = 0x800000;
const NEGOTIATE_128 = 0x20000000;
const NEGOTIATE_56 = 0x80000000;
const FLAGS =
  (NEGOTIATE_UNICODE |
    REQUEST_TARGET |
    NEGOTIATE_NTLM |
    NEGOTIATE_ALWAYS_SIGN |
    NEGOTIATE_EXTENDED_SESSIONSECURITY |
    NEGOTIATE_TARGET_INFO |
    NEGOTIATE_128 |
    NEGOTIATE_56) >>>
  0;

/** The user and domain, taking DOMAIN\user or user@domain apart. */
export function ntlmUser(auth: NtlmAuth): { user: string; domain: string } {
  const back = auth.username.indexOf("\\");
  if (!auth.domain && back !== -1)
    return {
      domain: auth.username.slice(0, back),
      user: auth.username.slice(back + 1),
    };
  return { user: auth.username, domain: auth.domain };
}

/** The first message (NEGOTIATE), as the Authorization header value. */
export function ntlmNegotiate(): string {
  const msg = Buffer.alloc(32);
  SIGNATURE.copy(msg, 0);
  msg.writeUInt32LE(1, 8);
  msg.writeUInt32LE(FLAGS, 12);
  // Empty domain and workstation fields, pointing at the end.
  msg.writeUInt32LE(32, 20);
  msg.writeUInt32LE(32, 28);
  return `NTLM ${msg.toString("base64")}`;
}

export interface NtlmChallenge {
  serverChallenge: Buffer;
  flags: number;
  targetInfo: Buffer;
}

/** The server's CHALLENGE from a WWW-Authenticate header, if it has one. */
export function parseNtlmChallenge(header: string): NtlmChallenge | null {
  for (const part of header.split(",")) {
    const m = /^\s*NTLM\s+([A-Za-z0-9+/=]+)\s*$/i.exec(part);
    if (!m) continue;
    const msg = Buffer.from(m[1], "base64");
    if (
      msg.length < 32 ||
      !msg.subarray(0, 8).equals(SIGNATURE) ||
      msg.readUInt32LE(8) !== 2
    )
      continue;
    const flags = msg.readUInt32LE(20);
    let targetInfo = Buffer.alloc(0);
    if (msg.length >= 48) {
      const len = msg.readUInt16LE(40);
      const offset = msg.readUInt32LE(44);
      if (offset + len <= msg.length)
        targetInfo = msg.subarray(offset, offset + len);
    }
    return { serverChallenge: msg.subarray(24, 32), flags, targetInfo };
  }
  return null;
}

/** The MsvAvTimestamp in the target info, if the server sent one. */
function serverTimestamp(info: Buffer): Buffer | undefined {
  for (let i = 0; i + 4 <= info.length;) {
    const id = info.readUInt16LE(i);
    const len = info.readUInt16LE(i + 2);
    if (id === 0) break;
    if (id === 7 && len === 8) return info.subarray(i + 4, i + 12);
    i += 4 + len;
  }
  return undefined;
}

/** Windows FILETIME: 100 ns steps since 1601, little-endian. */
function fileTime(ms = Date.now()): Buffer {
  const out = Buffer.alloc(8);
  out.writeBigUInt64LE((BigInt(ms) + BigInt(11644473600000)) * BigInt(10000));
  return out;
}

export interface NtlmResponses {
  lm: Buffer;
  nt: Buffer;
}

/** The NTLMv2 and LMv2 responses to a challenge. */
export function ntlmv2Responses(
  key: Buffer,
  challenge: NtlmChallenge,
  clientChallenge: Buffer,
  time?: Buffer,
): NtlmResponses {
  const stamp = time ?? serverTimestamp(challenge.targetInfo);
  const blob = Buffer.concat([
    Buffer.from([1, 1, 0, 0, 0, 0, 0, 0]),
    stamp ?? fileTime(),
    clientChallenge,
    Buffer.alloc(4),
    challenge.targetInfo,
    Buffer.alloc(4),
  ]);
  const proof = hmacMd5(key, challenge.serverChallenge, blob);
  // With a server timestamp, the LM response must be zeros (MS-NLMP 3.1.5.1.2).
  const lm =
    stamp && !time
      ? Buffer.alloc(24)
      : Buffer.concat([
          hmacMd5(key, challenge.serverChallenge, clientChallenge),
          clientChallenge,
        ]);
  return { lm, nt: Buffer.concat([proof, blob]) };
}

/** The third message (AUTHENTICATE), as the Authorization header value. */
export function ntlmAuthenticate(
  auth: NtlmAuth,
  challenge: NtlmChallenge,
  clientChallenge = randomBytes(8),
): string {
  const { user, domain } = ntlmUser(auth);
  const key = ntowfv2(user, auth.password, domain);
  const { lm, nt } = ntlmv2Responses(key, challenge, clientChallenge);
  const fields = [lm, nt, utf16(domain), utf16(user), utf16(auth.workstation)];
  const header = Buffer.alloc(64);
  SIGNATURE.copy(header, 0);
  header.writeUInt32LE(3, 8);
  let offset = header.length;
  fields.forEach((f, i) => {
    header.writeUInt16LE(f.length, 12 + i * 8);
    header.writeUInt16LE(f.length, 14 + i * 8);
    header.writeUInt32LE(offset, 16 + i * 8);
    offset += f.length;
  });
  // No session key.
  header.writeUInt32LE(offset, 56);
  header.writeUInt32LE(
    (FLAGS & (challenge.flags | NEGOTIATE_UNICODE)) >>> 0,
    60,
  );
  return `NTLM ${Buffer.concat([header, ...fields]).toString("base64")}`;
}
