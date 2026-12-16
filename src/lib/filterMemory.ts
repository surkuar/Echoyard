/** The last response filter used for each request (#95). */

const KEY = "echoyard-response-filters";
const LIMIT = 200;

function read(): [string, string][] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(saved) ? (saved as [string, string][]) : [];
  } catch {
    return [];
  }
}

export function recallFilter(requestId: string): string {
  return read().find(([id]) => id === requestId)?.[1] ?? "";
}

/** Newest last; the oldest are forgotten past the limit. */
export function rememberFilter(requestId: string, filter: string): void {
  const others = read().filter(([id]) => id !== requestId);
  const all: [string, string][] = filter
    ? [...others, [requestId, filter]]
    : others;
  try {
    localStorage.setItem(KEY, JSON.stringify(all.slice(-LIMIT)));
  } catch {
    // Full or unavailable: the filter just isn't remembered.
  }
}
