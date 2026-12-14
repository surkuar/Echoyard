/**
 * OAuth 2.0 (#52): get, keep and refresh access tokens. Tokens live apart from
 * requests, filed under the settings that got them, so they stay out of
 * exports, workspace files and history, and requests that share a folder's
 * auth share its token.
 *
 * Everything here is given its transport, so the app and the command line
 * use the same code.
 */
import type { OAuth2Auth, ProxyRequest, ProxyResult } from "./types";
import { interpolate, type VariableMap } from "./variables";

export interface OAuthToken {
  accessToken: string;
  refreshToken?: string;
  tokenType?: string;
  /** When it stops working, in ms since 1970; unset if the server didn't say. */
  expiresAt?: number;
}

export interface TokenStore {
  get: (key: string) => OAuthToken | undefined;
  set: (key: string, token: OAuthToken) => void;
}

export interface TokenOptions {
  transport: (request: ProxyRequest) => Promise<ProxyResult>;
  /** As the request's own setting: accept any TLS certificate. */
  insecure?: boolean;
  timeoutMs?: number;
  now?: () => number;
}

/** A problem to show as it is. */
export class OAuthError extends Error {}

/** A token this close to its end is replaced rather than sent. */
const EXPIRY_MARGIN_MS = 30_000;

const withScheme = (url: string) =>
  url && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url) ? `https://${url}` : url;

/** The settings with {{variables}} filled in. */
export function resolveOAuth(auth: OAuth2Auth, vars: VariableMap): OAuth2Auth {
  const I = (s: string) => interpolate(s, vars);
  return {
    type: "oauth2",
    grant: auth.grant,
    clientAuth: auth.clientAuth,
    tokenUrl: withScheme(I(auth.tokenUrl).trim()),
    authUrl: withScheme(I(auth.authUrl).trim()),
    clientId: I(auth.clientId),
    clientSecret: I(auth.clientSecret),
    scope: I(auth.scope),
    audience: I(auth.audience),
    username: I(auth.username),
    password: I(auth.password),
  };
}

/** What a token is filed under: everything that decides what it allows. */
export const tokenKey = (c: OAuth2Auth): string =>
  JSON.stringify([
    c.grant,
    c.tokenUrl,
    c.grant === "authorization_code" ? c.authUrl : "",
    c.clientId,
    c.scope,
    c.audience,
    c.grant === "password" ? c.username : "",
  ]);

export const isExpired = (token: OAuthToken, now = Date.now()): boolean =>
  token.expiresAt !== undefined && token.expiresAt - EXPIRY_MARGIN_MS <= now;

export function authorizationHeader(token: OAuthToken): [string, string] {
  const type = token.tokenType;
  // Servers write "bearer" in any case; APIs often want it capitalized.
  const scheme = !type || /^bearer$/i.test(type) ? "Bearer" : type;
  return ["Authorization", `${scheme} ${token.accessToken}`];
}

const given = (fields: [string, string][]) =>
  fields.filter(([, v]) => v !== "");

/** The POST to the token URL with `params`, and the client's credentials. */
function tokenRequest(
  config: OAuth2Auth,
  params: [string, string][],
  options: TokenOptions,
): ProxyRequest {
  const { clientId, clientSecret } = config;
  const headers: [string, string][] = [["Accept", "application/json"]];
  const fields = given(params);
  if (clientSecret && config.clientAuth === "basic") {
    // RFC 6749 2.3.1: each part is form-encoded first.
    const pair = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`;
    headers.push(["Authorization", `Basic ${btoa(pair)}`]);
  } else {
    fields.push(
      ...given([
        ["client_id", clientId],
        ["client_secret", clientSecret],
      ]),
    );
  }
  return {
    method: "POST",
    url: config.tokenUrl,
    headers,
    body: { type: "urlencoded", fields },
    // A redirect would carry the credentials along.
    followRedirects: false,
    ...(options.insecure ? { insecure: true } : {}),
    ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
  };
}

/** What asks for a new token, for the grants that need nobody present. */
export function grantParams(config: OAuth2Auth): [string, string][] {
  const common: [string, string][] = [
    ["scope", config.scope],
    ["audience", config.audience],
  ];
  return config.grant === "password"
    ? [
        ["grant_type", "password"],
        ["username", config.username],
        ["password", config.password],
        ...common,
      ]
    : [["grant_type", "client_credentials"], ...common];
}

export async function requestToken(
  config: OAuth2Auth,
  params: [string, string][],
  options: TokenOptions,
): Promise<OAuthToken> {
  const failed = (why: string) =>
    new OAuthError(`Couldn't get an OAuth token: ${why}`);
  if (!config.tokenUrl) throw failed("set the token URL on the Auth tab.");
  if (!config.clientId) throw failed("set the client ID on the Auth tab.");
  const result = await options.transport(tokenRequest(config, params, options));
  if (!result.ok) throw failed(result.error);
  let reply: Record<string, unknown> = {};
  try {
    reply = Object(JSON.parse(result.body)) as Record<string, unknown>;
  } catch {
    throw failed(`the reply (status ${result.status}) isn't JSON.`);
  }
  const { access_token, refresh_token, token_type, expires_in } = reply;
  if (result.status >= 300 || typeof access_token !== "string") {
    const why = [reply.error, reply.error_description]
      .filter((v) => typeof v === "string")
      .join(", ");
    throw failed(
      `the server answered ${result.status}${why ? `: ${why}` : " without an access token"}.`,
    );
  }
  const seconds = Number(expires_in);
  return {
    accessToken: access_token,
    ...(typeof refresh_token === "string"
      ? { refreshToken: refresh_token }
      : {}),
    ...(typeof token_type === "string" ? { tokenType: token_type } : {}),
    ...(seconds > 0
      ? { expiresAt: (options.now?.() ?? Date.now()) + seconds * 1000 }
      : {}),
  };
}

/** Get a new token with the refresh token, which is kept unless replaced. */
export async function refreshToken(
  config: OAuth2Auth,
  refresh: string,
  options: TokenOptions,
): Promise<OAuthToken> {
  const token = await requestToken(
    config,
    [
      ["grant_type", "refresh_token"],
      ["refresh_token", refresh],
    ],
    options,
  );
  return { refreshToken: refresh, ...token };
}

/** Requests sent at once share one fetch; a refresh token may work once. */
const pending = new Map<string, Promise<OAuthToken>>();

async function renew(
  config: OAuth2Auth,
  store: TokenStore,
  options: TokenOptions,
): Promise<OAuthToken> {
  const key = tokenKey(config);
  const cached = store.get(key);
  const interactive = config.grant === "authorization_code";
  if (cached && !isExpired(cached, options.now?.())) return cached;
  let token: OAuthToken | undefined;
  if (cached?.refreshToken) {
    try {
      token = await refreshToken(config, cached.refreshToken, options);
    } catch (err) {
      // Other grants can simply ask again.
      if (!(err instanceof OAuthError)) throw err;
      if (interactive)
        throw new OAuthError(
          `The token has expired; get a new one on the Auth tab. ${err.message}`,
        );
    }
  }
  if (!token) {
    if (interactive)
      throw new OAuthError(
        cached
          ? "The token has expired; get a new one on the Auth tab."
          : "There's no token yet; get one on the Auth tab.",
      );
    token = await requestToken(config, grantParams(config), options);
  }
  store.set(key, token);
  return token;
}

/**
 * The token to send with: the stored one, or a fresh one when it has run out
 * and that needs nobody present.
 */
export function currentToken(
  config: OAuth2Auth,
  store: TokenStore,
  options: TokenOptions,
): Promise<OAuthToken> {
  const key = tokenKey(config);
  let fetching = pending.get(key);
  if (!fetching) {
    fetching = renew(config, store, options).finally(() => pending.delete(key));
    pending.set(key, fetching);
  }
  return fetching;
}

/**
 * `request` as code snippets show it: with `token`, or a placeholder for one,
 * unless an Authorization header is set already.
 */
export function withTokenHeader(
  request: ProxyRequest,
  token?: OAuthToken,
): ProxyRequest {
  if (request.headers.some(([k]) => k.toLowerCase() === "authorization"))
    return request;
  return {
    ...request,
    headers: [
      ...request.headers,
      authorizationHeader(token ?? { accessToken: "{{access_token}}" }),
    ],
  };
}

// ---------- authorization code with PKCE ----------

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export const randomString = (): string =>
  base64url(crypto.getRandomValues(new Uint8Array(32)));

export async function createPkce(): Promise<{
  verifier: string;
  challenge: string;
}> {
  // Browsers only allow hashing on https:// and localhost.
  if (!crypto.subtle)
    throw new OAuthError(
      "Open Echoyard at localhost or over https to sign in with OAuth.",
    );
  const verifier = randomString();
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  return { verifier, challenge: base64url(new Uint8Array(hash)) };
}

/** Where to send the person to sign in. */
export function authorizationUrl(
  config: OAuth2Auth,
  redirectUri: string,
  state: string,
  challenge: string,
): string {
  if (!config.authUrl || !config.clientId)
    throw new OAuthError("Set the auth URL and client ID first.");
  let url: URL;
  try {
    url = new URL(config.authUrl);
  } catch {
    throw new OAuthError("The auth URL isn't a valid URL.");
  }
  // Nothing but a web page may be opened.
  if (url.protocol !== "https:" && url.protocol !== "http:")
    throw new OAuthError("The auth URL must start with https:// or http://.");
  for (const [k, v] of given([
    ["response_type", "code"],
    ["client_id", config.clientId],
    ["redirect_uri", redirectUri],
    ["scope", config.scope],
    ["audience", config.audience],
    ["state", state],
    ["code_challenge", challenge],
    ["code_challenge_method", "S256"],
  ]))
    url.searchParams.set(k, v);
  return url.toString();
}

/**
 * What the sign-in page sent back, as the parameters that swap its code for a
 * token; undefined if it answers a different sign-in.
 */
export function codeGrant(
  search: string,
  expected: { state: string; redirectUri: string; verifier: string },
): [string, string][] | undefined {
  const reply = new URLSearchParams(search);
  if (reply.get("state") !== expected.state) return undefined;
  const code = reply.get("code");
  if (!code) {
    const why = [reply.get("error"), reply.get("error_description")]
      .filter(Boolean)
      .join(", ");
    throw new OAuthError(
      `Sign-in failed: ${why || "no authorization code came back"}.`,
    );
  }
  return [
    ["grant_type", "authorization_code"],
    ["code", code],
    ["redirect_uri", expected.redirectUri],
    ["code_verifier", expected.verifier],
  ];
}
