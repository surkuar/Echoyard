import { runAssertions } from "./assertions";
import { buildProxyRequest } from "./buildProxyRequest";
import {
  responseCookieSources,
  type StoredCookie,
  withJarCookies,
} from "./cookieJar";
import { variablesError } from "./graphql";
import type { ProxyRequest, ProxyResult, RequestDraft } from "./types";
import {
  interpolate,
  type VariableMap,
  withDynamicVariables,
} from "./variables";

/**
 * What sending a request means, for the app and the command-line runner
 * alike: fill in variables, add cookies, send, keep the cookies that came
 * back and check the assertions.
 */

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
  ) => Promise<{ result: ProxyResult; cookieUrl?: string }>;
}

/** Send `draft`, its auth already resolved, with the variables `vars`. */
export async function sendDraft(
  draft: RequestDraft,
  vars: VariableMap,
  sender: Sender,
): Promise<ProxyResult> {
  const { body, method } = draft;
  if (body.mode === "graphql" && method !== "GET" && method !== "HEAD") {
    const error = variablesError(
      interpolate(body.graphql?.variables ?? "", vars),
    );
    // Not sent: the server would only answer with a parse error.
    if (error) return { ok: false, error, timeMs: 0 };
  }
  const request = buildProxyRequest(draft, withDynamicVariables(vars));
  const { result, cookieUrl } = await sender.transport(
    draft.sendCookies === false
      ? request
      : withJarCookies(request, sender.cookies()),
  );
  if (!result.ok) return result;
  if (result.cookies.length)
    sender.keepCookies(responseCookieSources(result, cookieUrl ?? result.url));
  if (!draft.assertions?.length) return result;
  const tests = runAssertions(draft.assertions, result, vars);
  return tests.length ? { ...result, tests } : result;
}
