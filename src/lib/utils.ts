import type { HttpMethod, KeyValue, RequestDraft } from "./types";

export function uid(): string {
  return crypto.randomUUID();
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
  };
}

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

export function statusColor(status: number): string {
  if (status >= 500) return "bg-rose-600 text-white";
  if (status >= 400) return "bg-orange-500 text-white";
  if (status >= 300) return "bg-sky-600 text-white";
  if (status >= 200) return "bg-emerald-600 text-white";
  return "bg-zinc-500 text-white";
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
