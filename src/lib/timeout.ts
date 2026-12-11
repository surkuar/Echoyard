/** Limits on requests and responses, shared by the proxy and the app. */

/** Timeout for a request that doesn't set one, in ms. */
export const DEFAULT_TIMEOUT_MS = 30_000;
/** The longest timeout the proxy allows, in ms. */
export const MAX_TIMEOUT_MS = 120_000;

/** A timeout in whole ms within 1..MAX_TIMEOUT_MS, or undefined if not set. */
export function clampTimeout(ms: number | undefined): number | undefined {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return undefined;
  return Math.min(Math.max(Math.round(ms), 1), MAX_TIMEOUT_MS);
}

/**
 * The most response body the proxy reads, in bytes. Past it the body is cut
 * and the response is flagged as truncated. ECHOYARD_MAX_RESPONSE_MB changes
 * it on the server.
 */
export const DEFAULT_MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

/** Bodies above this many bytes open in Raw instead of the JSON tree. */
export const LARGE_RESPONSE_BYTES = 1024 * 1024;
