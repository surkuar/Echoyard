import { runAssertions } from "./assertions";
import { type Captured, captureValues } from "./captures";
import { buildProxyRequest } from "./buildProxyRequest";
import {
  responseCookieSources,
  type StoredCookie,
  withJarCookies,
} from "./cookieJar";
import { variablesError } from "./graphql";
import { withDefaultScheme } from "./url";
import {
  currentToken,
  OAuthError,
  type OAuthToken,
  resolveOAuth,
  type TokenStore,
  withTokenHeader,
} from "./oauth2";
import type { ScriptLevel } from "./scripts/chain";
import {
  runScript,
  type ScriptInput,
  type ScriptOutput,
  type ScriptSend,
} from "./scripts/sandbox";
import type {
  ProxyRequest,
  ProxyResponse,
  ProxyResult,
  RequestDraft,
  ScriptLog,
  TestResult,
} from "./types";
import {
  interpolate,
  type VariableMap,
  withDynamicVariables,
} from "./variables";

/**
 * What sending a request means, for the app and the command-line runner
 * alike: run the scripts before it, fill in variables, add cookies, send,
 * keep the cookies that came back, run the scripts after it and check the
 * assertions.
 */

export interface ScriptHost {
  /** Outermost first: collection, folders, request. */
  chain: ScriptLevel[];
  /** The environment in use, as it is now. */
  environment: () => ScriptInput["env"];
  setEnvironmentVariables: (values: Record<string, string>) => void;
  setRuntimeVariables: (values: Record<string, string>) => void;
}

export interface Sender {
  /** The cookie jar as it is now. */
  cookies: () => StoredCookie[];
  /** Keep the cookies a response set. */
  keepCookies: (sources: ReturnType<typeof responseCookieSources>) => void;
  /**
   * Perform `request`. `cookieUrl` overrides which URL the response's cookies
   * belong to, for a mock server answering on the request's behalf.
   */
  transport: (
    request: ProxyRequest,
    /** `main`: the request being sent, not a token or a script's. */
    options?: { main: boolean },
  ) => Promise<{ result: ProxyResult; cookieUrl?: string }>;
  scripts?: ScriptHost;
  /** Keep the variables the request's captures took from a response. */
  keepVariables?: (values: Captured[]) => void;
  /** Where OAuth 2.0 tokens are kept; unset, one is fetched for each send. */
  tokens?: TokenStore;
}

/** The request as a script sees it, before variables are filled in. */
const scriptRequest = (draft: RequestDraft): ScriptInput["request"] => ({
  method: draft.method,
  url: draft.url,
  headers: draft.headers
    .filter((h) => h.enabled && h.key)
    .map((h) => [h.key, h.value]),
  ...(draft.body.mode === "raw" ? { body: draft.body.raw } : {}),
});

/** `draft` with what a script changed about the request. */
function applyChanges(
  draft: RequestDraft,
  before: ScriptInput["request"],
  after: ScriptOutput["request"],
): RequestDraft {
  let next = draft;
  if (after.method !== before.method)
    next = { ...next, method: after.method as RequestDraft["method"] };
  if (after.url !== before.url) next = { ...next, url: after.url };
  if (JSON.stringify(after.headers) !== JSON.stringify(before.headers))
    next = {
      ...next,
      headers: after.headers.map(([key, value], i) => ({
        id: `script:${i}`,
        key,
        value,
        enabled: true,
      })),
    };
  if (after.bodySet)
    next = {
      ...next,
      body: { ...next.body, mode: "raw", raw: after.body ?? "" },
    };
  return next;
}

/** Runs one phase of every level's script, carrying their effects along. */
async function runScripts(
  phase: "pre" | "post",
  start: RequestDraft,
  variables: () => VariableMap,
  host: ScriptHost,
  seen: { logs: ScriptLog[]; tests: TestResult[] },
  send: ScriptSend,
  response?: ScriptInput["response"],
  sent?: ScriptInput["request"],
): Promise<{ draft: RequestDraft; failed?: string }> {
  let draft = start;
  for (const level of host.chain) {
    const code = level[phase];
    if (!code?.trim()) continue;
    const before = sent ?? scriptRequest(draft);
    const out = await runScript(
      code,
      {
        request: before,
        response,
        env: host.environment(),
        vars: { ...variables() },
      },
      send,
    );
    seen.logs.push(...out.logs);
    for (const t of out.tests)
      seen.tests.push({ id: `script:${seen.tests.length}`, ...t });
    if (Object.keys(out.env).length) host.setEnvironmentVariables(out.env);
    if (Object.keys(out.vars).length) host.setRuntimeVariables(out.vars);
    if (out.error) {
      const when = phase === "pre" ? "Before-request" : "After-response";
      const failed = `${when} script of ${level.name} failed. ${out.error}`;
      if (phase === "pre") return { draft, failed };
      seen.tests.push({
        id: `script:${seen.tests.length}`,
        name: `${when} script of ${level.name}`,
        passed: false,
        message: out.error,
      });
    } else if (phase === "pre")
      draft = applyChanges(draft, before, out.request);
  }
  return { draft };
}

const responseForScripts = (
  r: ProxyResponse,
): NonNullable<ScriptInput["response"]> => {
  const headers: Record<string, string> = {};
  for (const [k, v] of r.headers) {
    const name = k.toLowerCase();
    headers[name] = name in headers ? `${headers[name]}, ${v}` : v;
  }
  return {
    status: r.status,
    statusText: r.statusText,
    headers,
    // Binary bodies aren't text a script could use.
    body: r.bodyEncoding === "utf8" ? r.body : "",
    responseTime: r.timeMs,
  };
};

/**
 * A script's sendRequest (#91): sent the way the request itself would be, with
 * the cookie jar, mocks and network settings.
 */
const scriptSend =
  (sender: Sender, draft: RequestDraft): ScriptSend =>
  async ({ method, url, headers, body }) => {
    const request: ProxyRequest = {
      method: method as ProxyRequest["method"],
      // As in the URL bar, a bare host gets https:// (#106).
      url: withDefaultScheme(url),
      headers,
      ...(body !== undefined ? { body: { type: "text", text: body } } : {}),
      ...(draft.timeoutMs ? { timeoutMs: draft.timeoutMs } : {}),
      ...(draft.skipTlsVerify ? { insecure: true } : {}),
    };
    const { result, cookieUrl } = await sender.transport(
      draft.sendCookies === false
        ? request
        : withJarCookies(request, sender.cookies()),
    );
    if (!result.ok) throw new Error(result.error);
    if (result.cookies.length)
      sender.keepCookies(
        responseCookieSources(result, cookieUrl ?? result.url),
      );
    return responseForScripts(result);
  };

/**
 * Send `draft`, its auth already resolved. `variables` is asked again after
 * scripts, which may have set some.
 */
export async function sendDraft(
  draft: RequestDraft,
  variables: () => VariableMap,
  sender: Sender,
): Promise<ProxyResult> {
  const seen: { logs: ScriptLog[]; tests: TestResult[] } = {
    logs: [],
    tests: [],
  };
  const logged = () => (seen.logs.length ? { logs: seen.logs } : {});
  const host = sender.scripts;
  const send = scriptSend(sender, draft);

  let ready = draft;
  if (host) {
    const pre = await runScripts("pre", draft, variables, host, seen, send);
    if (pre.failed)
      return { ok: false, error: pre.failed, timeMs: 0, ...logged() };
    ready = pre.draft;
  }

  const vars = variables();
  const { body, method } = ready;
  if (body.mode === "graphql" && method !== "GET" && method !== "HEAD") {
    const error = variablesError(
      interpolate(body.graphql?.variables ?? "", vars),
    );
    // Not sent: the server would only answer with a parse error.
    if (error) return { ok: false, error, timeMs: 0, ...logged() };
  }
  let request = buildProxyRequest(ready, withDynamicVariables(vars));
  const hasAuthorization = request.headers.some(
    ([k]) => k.toLowerCase() === "authorization",
  );
  if (ready.auth.type === "oauth2" && !hasAuthorization) {
    try {
      const fetched = new Map<string, OAuthToken>();
      const token = await currentToken(
        resolveOAuth(ready.auth, vars),
        sender.tokens ?? {
          get: (key) => fetched.get(key),
          set: (key, value) => fetched.set(key, value),
        },
        {
          transport: async (r) => (await sender.transport(r)).result,
          insecure: ready.skipTlsVerify,
          timeoutMs: ready.timeoutMs,
        },
      );
      request = withTokenHeader(request, token);
    } catch (err) {
      if (!(err instanceof OAuthError)) throw err;
      return { ok: false, error: err.message, timeMs: 0, ...logged() };
    }
  }
  const { result, cookieUrl } = await sender.transport(
    ready.sendCookies === false
      ? request
      : withJarCookies(request, sender.cookies()),
    { main: true },
  );
  if (!result.ok) return { ...result, ...logged() };
  if (result.cookies.length)
    sender.keepCookies(responseCookieSources(result, cookieUrl ?? result.url));
  // Before the after-response scripts, which may use them.
  const captured = captureValues(ready.captures, result);
  if (captured.length) sender.keepVariables?.(captured);

  if (host)
    await runScripts(
      "post",
      ready,
      variables,
      host,
      seen,
      send,
      responseForScripts(result),
      // What was actually sent, variables filled in.
      {
        method: request.method,
        url: request.url,
        headers: request.headers,
        ...(request.body?.type === "text" ? { body: request.body.text } : {}),
      },
    );
  const tests = [
    ...seen.tests,
    ...runAssertions(ready.assertions ?? [], result, variables()),
  ];
  return { ...result, ...(tests.length ? { tests } : {}), ...logged() };
}
