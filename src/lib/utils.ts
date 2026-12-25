import type { HttpMethod, KeyValue, RequestDraft } from "./types";

export function uid(): string {
  return crypto.randomUUID();
}

/** FNV-1a: enough to tell whether some text changed. */
export function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(h >>> 0).toString(16)}`;
}

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(" ");
}

export function emptyRow(): KeyValue {
  return { id: uid(), key: "", value: "", enabled: true };
}

export function newRequest(partial: Partial<RequestDraft> = {}): RequestDraft {
  return {
    id: uid(),
    name: "Untitled request",
    method: "GET",
    url: "",
    params: [],
    headers: [],
    auth: { type: "none" },
    body: {
      mode: "none",
      raw: "",
      rawLanguage: "json",
      formData: [],
      urlencoded: [],
    },
    ...partial,
    ...(!partial.kind && isSocketUrl(partial.url) ? { kind: "websocket" } : {}),
  };
}

/** Whether a URL can only be a WebSocket one. */
export const isSocketUrl = (url = ""): boolean => /^\s*wss?:\/\//i.test(url);

export const isGrpcUrl = (url = ""): boolean => /^\s*grpcs?:\/\//i.test(url);

/** Tailwind classes for a method badge (text colour). */
export const METHOD_COLORS: Record<HttpMethod, string> = {
  GET: "text-emerald-600 dark:text-emerald-400",
  POST: "text-amber-600 dark:text-amber-400",
  PUT: "text-sky-600 dark:text-sky-400",
  PATCH: "text-violet-600 dark:text-violet-400",
  DELETE: "text-rose-600 dark:text-rose-400",
  HEAD: "text-teal-600 dark:text-teal-400",
  OPTIONS: "text-fuchsia-600 dark:text-fuchsia-400",
};

/** A request's badge: its method, WS for a WebSocket, or gRPC. */
export function methodBadge({
  method,
  kind,
}: Pick<RequestDraft, "method" | "kind">) {
  if (kind === "grpc")
    return { label: "gRPC", color: "text-cyan-600 dark:text-cyan-400" };
  if (kind === "websocket")
    return { label: "WS", color: "text-indigo-600 dark:text-indigo-400" };
  return {
    label: method === "DELETE" ? "DEL" : method,
    color: METHOD_COLORS[method],
  };
}

export function statusColor(status: number): string {
  // Soft tinted pills: readable in both themes without shouting.
  if (status >= 500)
    return "bg-rose-500/15 text-rose-700 ring-rose-500/30 dark:text-rose-300";
  if (status >= 400)
    return "bg-orange-500/15 text-orange-700 ring-orange-500/30 dark:text-orange-300";
  if (status >= 300)
    return "bg-sky-500/15 text-sky-700 ring-sky-500/30 dark:text-sky-300";
  if (status >= 200)
    return "bg-emerald-500/15 text-emerald-700 ring-emerald-500/30 dark:text-emerald-300";
  return "bg-zinc-500/15 text-zinc-700 ring-zinc-500/30 dark:text-zinc-300";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
