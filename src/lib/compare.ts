/** Comparing two responses (#96). */
import { stringifyJson } from "./jsonPath";
import { isContainer, parseJson, type Json } from "./jsonTree";
import type { HistoryEntry, ProxyResponse, RequestDraft } from "./types";

/** The same document with every object's keys in order. */
function sortKeys(value: Json): Json {
  if (!isContainer(value)) return value;
  if (Array.isArray(value)) return value.map(sortKeys);
  return Object.fromEntries(
    Object.keys(value)
      .sort()
      .map((key) => [key, sortKeys(value[key])]),
  );
}

/**
 * A body as text to compare: JSON pretty-printed with stable key order, so
 * that only real differences show; anything else as it is.
 */
export function comparableBody(response: ProxyResponse): {
  text: string;
  json: boolean;
} {
  if (response.bodyEncoding === "base64")
    return {
      // Not readable, but equal bytes give equal text.
      text: `Binary data, ${response.sizeBytes} bytes\n${response.body.replace(/.{76}/g, "$&\n")}`,
      json: false,
    };
  try {
    return {
      text: stringifyJson(sortKeys(parseJson(response.body))),
      json: true,
    };
  } catch {
    return { text: response.body, json: false };
  }
}

/**
 * The response before one of `request`'s in History (newest first). The one
 * being compared is the entry `id`, the entry sent at `savedAt` (reopened from
 * History), or with neither, the latest one for the request.
 */
export function previousEntry(
  history: HistoryEntry[],
  request: RequestDraft,
  { id, savedAt }: { id?: string; savedAt?: string | number },
): HistoryEntry | undefined {
  const same = ({ request: other }: HistoryEntry) =>
    other.method === request.method &&
    other.url === request.url &&
    other.grpc?.service === request.grpc?.service &&
    other.grpc?.method === request.grpc?.method;
  const own = history.findIndex((h) =>
    id ? h.id === id : savedAt ? h.sentAt === savedAt : same(h),
  );
  return history.slice(own + 1).find(same);
}

export interface HeaderRow {
  name: string;
  /** Undefined when that side doesn't have the header. */
  left?: string;
  right?: string;
  differs: boolean;
}

function byName(headers: [string, string][]) {
  const out = new Map<string, { name: string; value: string }>();
  for (const [name, value] of headers) {
    const key = name.toLowerCase();
    const seen = out.get(key);
    out.set(key, {
      name: seen?.name ?? name,
      value: seen ? `${seen.value}\n${value}` : value,
    });
  }
  return out;
}

/** Both sides' headers by name (ignoring case), in alphabetical order. */
export function compareHeaders(
  left: [string, string][],
  right: [string, string][],
): HeaderRow[] {
  const a = byName(left);
  const b = byName(right);
  return [...new Set([...a.keys(), ...b.keys()])].sort().map((key) => {
    const l = a.get(key);
    const r = b.get(key);
    return {
      name: (l ?? r)!.name,
      left: l?.value,
      right: r?.value,
      differs: l?.value !== r?.value,
    };
  });
}
