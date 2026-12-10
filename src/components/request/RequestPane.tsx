"use client";

import { useState } from "react";
import { Loader2, Save, Send } from "lucide-react";
import {
  COMMON_HEADERS,
  headerValueSuggestions,
} from "@/lib/headerSuggestions";
import { HTTP_METHODS, type HttpMethod } from "@/lib/types";
import { cn, METHOD_COLORS } from "@/lib/utils";
import { variableMap } from "@/lib/variables";
import { selectActiveEnvironment, useAppStore } from "@/store/useAppStore";
import KeyValueEditor from "@/components/ui/KeyValueEditor";
import VariableInput from "@/components/ui/VariableInput";
import AuthEditor from "./AuthEditor";
import BodyEditor from "./BodyEditor";

const TABS = ["Params", "Auth", "Headers", "Body"] as const;
type Tab = (typeof TABS)[number];

export default function RequestPane() {
  const draft = useAppStore((s) => s.draft);
  const updateDraft = useAppStore((s) => s.updateDraft);
  const setUrl = useAppStore((s) => s.setUrl);
  const setParams = useAppStore((s) => s.setParams);
  const send = useAppStore((s) => s.send);
  const sending = useAppStore((s) => s.sending);
  const env = useAppStore(selectActiveEnvironment);
  const [tab, setTab] = useState<Tab>("Params");

  const vars = variableMap(env);

  const badge = (t: Tab): string | number | null => {
    if (t === "Params")
      return draft.params.filter((p) => p.enabled && p.key).length || null;
    if (t === "Headers")
      return draft.headers.filter((h) => h.enabled && h.key).length || null;
    if (t === "Auth") return draft.auth.type === "none" ? null : "•";
    if (t === "Body") return draft.body.mode === "none" ? null : "•";
    return null;
  };

  return (
    <div className="flex h-full flex-col">
      <form
        className="flex gap-2 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="flex min-w-0 flex-1 rounded-md border border-zinc-300 focus-within:border-orange-500 dark:border-zinc-700">
          <select
            value={draft.method}
            onChange={(e) =>
              updateDraft({ method: e.target.value as HttpMethod })
            }
            aria-label="HTTP method"
            className={cn(
              "w-28 shrink-0 rounded-l-md border-r border-zinc-300 bg-zinc-50 px-2 text-sm font-bold outline-none dark:border-zinc-700 dark:bg-zinc-900",
              METHOD_COLORS[draft.method],
            )}
          >
            {HTTP_METHODS.map((m) => (
              <option key={m} value={m} className={METHOD_COLORS[m]}>
                {m}
              </option>
            ))}
          </select>
          <VariableInput
            value={draft.url}
            onChange={setUrl}
            variables={vars}
            placeholder="Enter a URL, e.g. {{baseUrl}}/users"
            aria-label="Request URL"
          />
        </div>
        <button
          type="submit"
          disabled={sending || !draft.url.trim()}
          className="flex items-center gap-1.5 rounded-md bg-orange-500 px-4 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-60"
        >
          {sending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          Send
        </button>
        <button
          type="button"
          disabled
          title="Saving to collections arrives in step 3"
          className="flex items-center gap-1.5 rounded-md border border-zinc-300 px-3 text-sm disabled:opacity-50 dark:border-zinc-700"
        >
          <Save className="h-4 w-4" />
          Save
        </button>
      </form>

      <div
        role="tablist"
        aria-label="Request options"
        className="flex gap-4 border-b border-zinc-200 px-3 text-sm dark:border-zinc-800"
      >
        {TABS.map((t) => {
          const b = badge(t);
          return (
            <button
              key={t}
              role="tab"
              aria-selected={tab === t}
              onClick={() => setTab(t)}
              className={cn(
                "-mb-px flex items-center gap-1 py-2",
                tab === t
                  ? "border-b-2 border-orange-500 font-medium"
                  : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
              )}
            >
              {t}
              {b !== null && (
                <span className="text-xs text-emerald-600 dark:text-emerald-400">
                  {typeof b === "number" ? `(${b})` : b}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <div
        role="tabpanel"
        aria-label={tab}
        className="min-h-0 flex-1 overflow-auto p-3"
      >
        {tab === "Params" && (
          <KeyValueEditor
            label="Query parameters"
            rows={draft.params}
            onChange={setParams}
          />
        )}
        {tab === "Auth" && <AuthEditor />}
        {tab === "Headers" && (
          <KeyValueEditor
            label="Headers"
            rows={draft.headers}
            onChange={(headers) => updateDraft({ headers })}
            keyPlaceholder="Header"
            keySuggestions={COMMON_HEADERS}
            valueSuggestions={headerValueSuggestions}
          />
        )}
        {tab === "Body" && <BodyEditor />}
      </div>
    </div>
  );
}
