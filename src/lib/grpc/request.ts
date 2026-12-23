/** Turn a gRPC draft into what the server is asked to call (#98). */
import { buildProxyRequest } from "../buildProxyRequest";
import { type OAuthToken, withTokenHeader } from "../oauth2";
import type { ProxyRequest, RequestDraft } from "../types";
import { interpolate, type VariableMap } from "../variables";
import type { GrpcCall } from "./types";

/** `draft`, its auth already resolved, with `variables` filled in. */
export function grpcCall(
  draft: RequestDraft,
  variables: VariableMap,
  defaultTimeoutMs: number,
): GrpcCall {
  const { auth } = draft;
  if (
    auth.type === "digest" ||
    auth.type === "awsv4" ||
    auth.type === "oauth1" ||
    auth.type === "ntlm"
  )
    throw new Error(
      "Digest, AWS, OAuth 1.0 and NTLM auth aren't supported for gRPC.",
    );
  if (auth.type === "apikey" && auth.addTo === "query")
    throw new Error("gRPC has no query string: send the API key in a header.");
  // Metadata is headers and auth, built as for an HTTP request.
  const built = buildProxyRequest(
    {
      ...draft,
      kind: undefined,
      method: "GET",
      url: "http://grpc.invalid",
      params: [],
    },
    variables,
  );
  return {
    url: interpolate(draft.url, variables).trim(),
    protoFile: interpolate(draft.grpc?.protoFile ?? "", variables),
    metadata: built.headers,
    timeoutMs: draft.timeoutMs ?? defaultTimeoutMs,
    ...(draft.skipTlsVerify ? { insecure: true } : {}),
    service: draft.grpc?.service ?? "",
    method: draft.grpc?.method ?? "",
    message: interpolate(draft.message ?? "", variables),
  };
}

/** Metadata set by hand wins over an OAuth token. */
export const hasAuthorization = ({ metadata }: GrpcCall): boolean =>
  metadata.some(([name]) => name.toLowerCase() === "authorization");

/** `call` with an OAuth 2.0 token in its metadata (#52). */
export const withToken = (call: GrpcCall, token: OAuthToken): GrpcCall => ({
  ...call,
  metadata: withTokenHeader({ headers: call.metadata } as ProxyRequest, token)
    .headers,
});

/** A method that keeps a connection open, shown as a message log. */
export const isStreaming = (draft: RequestDraft): boolean =>
  draft.kind === "grpc" && !!draft.grpc && draft.grpc.methodType !== "unary";
