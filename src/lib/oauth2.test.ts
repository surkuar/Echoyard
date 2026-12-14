import { describe, expect, it } from "vitest";
import { defaultAuth } from "./auth";
import {
  authorizationUrl,
  codeGrant,
  createPkce,
  currentToken,
  grantParams,
  type OAuthToken,
  requestToken,
  resolveOAuth,
  tokenKey,
  type TokenStore,
  withTokenHeader,
} from "./oauth2";
import { sendDraft } from "./sendDraft";
import type { OAuth2Auth, ProxyRequest, ProxyResult } from "./types";
import { newRequest } from "./utils";

const config = (patch: Partial<OAuth2Auth> = {}): OAuth2Auth => ({
  ...(defaultAuth("oauth2") as OAuth2Auth),
  tokenUrl: "https://id.test/token",
  authUrl: "https://id.test/authorize",
  clientId: "my app",
  clientSecret: "s:e",
  ...patch,
});

const reply = (status: number, body: unknown): ProxyResult => ({
  ok: true,
  status,
  statusText: "",
  headers: [],
  cookies: [],
  body: typeof body === "string" ? body : JSON.stringify(body),
  bodyEncoding: "utf8",
  sizeBytes: 0,
  timeMs: 1,
  url: "https://id.test/token",
  contentType: "application/json",
});

/** A token server answering with `replies` in turn. */
function server(...replies: ProxyResult[]) {
  const sent: ProxyRequest[] = [];
  return {
    sent,
    transport: async (r: ProxyRequest) => {
      sent.push(r);
      return replies.shift() ?? reply(500, {});
    },
  };
}

const fields = (r: ProxyRequest) =>
  Object.fromEntries(r.body?.type === "urlencoded" ? r.body.fields : []);

function store(tokens: Record<string, OAuthToken> = {}): TokenStore {
  return {
    get: (k) => tokens[k],
    set: (k, t) => {
      tokens[k] = t;
    },
  };
}

describe("token requests (#52)", () => {
  it("send the client as Basic auth, or in the body", async () => {
    const s = server(
      reply(200, { access_token: "a", expires_in: 60, token_type: "bearer" }),
      reply(200, { access_token: "b" }),
    );
    const token = await requestToken(
      config({ scope: "read", audience: "api" }),
      grantParams(config({ scope: "read", audience: "api" })),
      { transport: s.transport, now: () => 1000 },
    );
    expect(token).toEqual({
      accessToken: "a",
      tokenType: "bearer",
      expiresAt: 61_000,
    });
    expect(s.sent[0]).toMatchObject({
      method: "POST",
      followRedirects: false,
    });
    expect(fields(s.sent[0])).toEqual({
      grant_type: "client_credentials",
      scope: "read",
      audience: "api",
    });
    expect(s.sent[0].headers).toContainEqual([
      "Authorization",
      `Basic ${btoa("my%20app:s%3Ae")}`,
    ]);

    const body = config({ clientAuth: "body", grant: "password" });
    await requestToken(
      body,
      grantParams({ ...body, username: "u", password: "p" }),
      { transport: s.transport, insecure: true, timeoutMs: 5 },
    );
    expect(fields(s.sent[1])).toEqual({
      grant_type: "password",
      username: "u",
      password: "p",
      client_id: "my app",
      client_secret: "s:e",
    });
    expect(s.sent[1]).toMatchObject({ insecure: true, timeoutMs: 5 });
  });

  it("say what went wrong", async () => {
    const ask = (result: ProxyResult, patch: Partial<OAuth2Auth> = {}) =>
      requestToken(config(patch), [], { transport: server(result).transport });
    await expect(ask(reply(200, {}), { tokenUrl: "" })).rejects.toThrow(
      "token URL",
    );
    await expect(ask(reply(200, {}), { clientId: "" })).rejects.toThrow(
      "client ID",
    );
    await expect(
      ask({ ok: false, error: "no route", timeMs: 0 }),
    ).rejects.toThrow("no route");
    await expect(ask(reply(200, "<html>"))).rejects.toThrow("isn't JSON");
    await expect(ask(reply(200, {}))).rejects.toThrow(
      "without an access token",
    );
    await expect(
      ask(reply(401, { error: "invalid_client", error_description: "who?" })),
    ).rejects.toThrow("401: invalid_client, who?");
  });

  it("reuse a token until it is about to expire, then refresh it", async () => {
    const tokens = store();
    let now = 0;
    const s = server(
      reply(200, { access_token: "1", refresh_token: "r", expires_in: 100 }),
      reply(200, { access_token: "2", expires_in: 100 }),
      reply(400, { error: "invalid_grant" }),
      reply(200, { access_token: "3" }),
    );
    const get = () =>
      currentToken(config(), tokens, {
        transport: s.transport,
        now: () => now,
      });
    expect((await get()).accessToken).toBe("1");
    expect((await get()).accessToken).toBe("1");
    now = 80_000;
    const second = await get();
    expect(second).toMatchObject({ accessToken: "2", refreshToken: "r" });
    expect(fields(s.sent[1])).toMatchObject({ grant_type: "refresh_token" });
    // A refused refresh falls back to asking anew.
    now = 500_000;
    expect((await get()).accessToken).toBe("3");
    expect(fields(s.sent[3]).grant_type).toBe("client_credentials");
  });

  it("fetch once for requests sent together", async () => {
    const s = server(reply(200, { access_token: "one" }));
    const tokens = store();
    const get = () =>
      currentToken(config({ clientId: "together" }), tokens, {
        transport: s.transport,
      });
    const got = await Promise.all([get(), get()]);
    expect(got.map((t) => t.accessToken)).toEqual(["one", "one"]);
    expect(s.sent).toHaveLength(1);
  });

  it("never sign in on their own", async () => {
    const c = config({ grant: "authorization_code" });
    const s = server(reply(400, { error: "invalid_grant" }));
    const get = (tokens: TokenStore) =>
      currentToken(c, tokens, { transport: s.transport });
    await expect(get(store())).rejects.toThrow("no token yet");
    const old = { accessToken: "x", expiresAt: 0 };
    await expect(get(store({ [tokenKey(c)]: old }))).rejects.toThrow(
      "has expired",
    );
    await expect(
      get(store({ [tokenKey(c)]: { ...old, refreshToken: "r" } })),
    ).rejects.toThrow(/has expired.*invalid_grant/);
  });
});

describe("authorization code with PKCE (#52)", () => {
  const expected = {
    state: "st",
    redirectUri: "http://localhost/oauth/callback",
    verifier: "v",
  };

  it("builds the sign-in URL", async () => {
    const { verifier, challenge } = await createPkce();
    expect(verifier).toMatch(/^[\w-]{43}$/);
    expect(challenge).toMatch(/^[\w-]{43}$/);
    const url = new URL(
      authorizationUrl(
        config({ scope: "a b" }),
        expected.redirectUri,
        "st",
        challenge,
      ),
    );
    expect(Object.fromEntries(url.searchParams)).toEqual({
      response_type: "code",
      client_id: "my app",
      redirect_uri: expected.redirectUri,
      scope: "a b",
      state: "st",
      code_challenge: challenge,
      code_challenge_method: "S256",
    });
  });

  it("only opens web pages", () => {
    const open = (authUrl: string) => () =>
      authorizationUrl(config({ authUrl }), "r", "s", "c");
    expect(open("javascript:alert(1)")).toThrow("http");
    expect(open("not a url")).toThrow("valid URL");
    expect(open("")).toThrow("auth URL");
  });

  it("takes the code only from its own sign-in", () => {
    expect(codeGrant("?state=other&code=c", expected)).toBeUndefined();
    expect(codeGrant("?state=st&code=c", expected)).toContainEqual([
      "code_verifier",
      "v",
    ]);
    expect(() => codeGrant("?state=st&error=access_denied", expected)).toThrow(
      "access_denied",
    );
    expect(() => codeGrant("?state=st", expected)).toThrow(
      "no authorization code",
    );
  });
});

describe("OAuth when sending (#52)", () => {
  const draft = () =>
    newRequest({
      url: "https://api.test/x",
      auth: config({ clientId: "{{id}}", tokenUrl: "id.test/token" }),
    });
  const sender = (s: ReturnType<typeof server>, tokens?: TokenStore) => ({
    cookies: () => [],
    keepCookies: () => {},
    tokens,
    transport: async (r: ProxyRequest) => ({ result: await s.transport(r) }),
  });

  it("fills in variables, gets a token and adds it", async () => {
    const s = server(reply(200, { access_token: "T" }), reply(200, {}));
    const result = await sendDraft(draft(), () => ({ id: "abc" }), sender(s));
    expect(result.ok).toBe(true);
    expect(s.sent[0].url).toBe("https://id.test/token");
    expect(s.sent[1].headers).toContainEqual(["Authorization", "Bearer T"]);
    expect(resolveOAuth(config({ clientId: "{{id}}" }), { id: "z" })).toEqual(
      config({ clientId: "z" }),
    );
  });

  it("sends nothing without a token", async () => {
    const s = server(reply(401, { error: "invalid_client" }));
    const result = await sendDraft(
      draft(),
      () => ({ id: "refused" }),
      sender(s, store()),
    );
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toContain("invalid_client");
    expect(s.sent).toHaveLength(1);
  });

  it("leaves an Authorization header of your own alone", async () => {
    const s = server(reply(200, {}));
    const own = {
      ...draft(),
      headers: [
        { id: "h", key: "authorization", value: "mine", enabled: true },
      ],
    };
    await sendDraft(own, () => ({}), sender(s));
    expect(s.sent).toHaveLength(1);
    expect(withTokenHeader(s.sent[0]).headers).toEqual(s.sent[0].headers);
  });

  it("shows a placeholder in snippets", () => {
    const request = withTokenHeader({ method: "GET", url: "u", headers: [] });
    expect(request.headers).toEqual([
      ["Authorization", "Bearer {{access_token}}"],
    ]);
  });
});
