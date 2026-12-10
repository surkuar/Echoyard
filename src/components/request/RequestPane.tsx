"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Code2, FilePlus2, Loader2, Save, Send } from "lucide-react";
import { findNode } from "@/lib/tree";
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
import CodeDrawer from "./CodeDrawer";
import SaveDialog from "./SaveDialog";

const TABS = ["Params", "Auth", "Headers", "Body", "Settings"] as const;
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
  const collections = useAppStore((s) => s.collections);
  const saveDraft = useAppStore((s) => s.saveDraft);
  const newDraft = useAppStore((s) => s.newDraft);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);
  const [codeOpen, setCodeOpen] = useState(false);

  const saved = draft.savedId
    ? findNode(collections, draft.savedId)
    : undefined;
  const isSaved = saved?.type === "request";
  const dirty = useMemo(() => {
    if (saved?.type !== "request") return false;
    const strip = (r: typeof draft) =>
      JSON.stringify({ ...r, savedId: undefined });
    return strip(saved.request) !== strip(draft);
  }, [saved, draft]);

  const save = () => {
    if (saveDraft()) {
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1200);
    } else setSaving(true);
  };

  // Ctrl/Cmd+S saves.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const vars = variableMap(env);

  const badge = (t: Tab): string | number | null => {
    if (t === "Params")
      return draft.params.filter((p) => p.enabled && p.key).length || null;
    if (t === "Headers")
      return draft.headers.filter((h) => h.enabled && h.key).length || null;
    if (t === "Auth") return draft.auth.type === "none" ? null : "•";
    if (t === "Body") return draft.body.mode === "none" ? null : "•";
    if (t === "Settings") return draft.followRedirects === false ? "•" : null;
    return null;
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-2 px-3 pt-2 text-sm">
        <input
          value={draft.name}
          onChange={(e) => updateDraft({ name: e.target.value })}
          aria-label="Request name"
          className="min-w-0 flex-1 truncate rounded bg-transparent px-1 py-0.5 font-medium outline-none hover:bg-zinc-100 focus:bg-zinc-100 dark:hover:bg-zinc-900 dark:focus:bg-zinc-900"
        />
        {isSaved ? (
          dirty && (
            <span
              className="text-xs text-amber-600 dark:text-amber-400"
              title="Unsaved changes"
            >
              ● Unsaved changes
            </span>
          )
        ) : (
          <span className="text-xs text-zinc-500">Not saved</span>
        )}
        <button
          onClick={newDraft}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-xs text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          title="New request"
        >
          <FilePlus2 className="h-3.5 w-3.5" />
          New
        </button>
      </div>
      <form
        className="flex gap-2 px-3 pt-1.5 pb-3"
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
          onClick={save}
          title={
            isSaved ? "Save (Ctrl/⌘+S)" : "Save to a collection (Ctrl/⌘+S)"
          }
          className="flex items-center gap-1.5 rounded-md border border-zinc-300 px-3 text-sm hover:border-orange-500 dark:border-zinc-700"
        >
          {savedFlash ? (
            <Check className="h-4 w-4 text-emerald-500" />
          ) : (
            <Save className="h-4 w-4" />
          )}
          {savedFlash ? "Saved" : "Save"}
        </button>
        <button
          type="button"
          onClick={() => setCodeOpen((o) => !o)}
          aria-pressed={codeOpen}
          title="Generate code"
          className={cn(
            "flex items-center gap-1.5 rounded-md border px-3 text-sm hover:border-orange-500",
            codeOpen
              ? "border-orange-500"
              : "border-zinc-300 dark:border-zinc-700",
          )}
        >
          <Code2 className="h-4 w-4" />
          Code
        </button>
      </form>
      {saving && <SaveDialog open onClose={() => setSaving(false)} />}
      <CodeDrawer open={codeOpen} onClose={() => setCodeOpen(false)} />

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
        {tab === "Settings" && (
          <div className="flex max-w-xl flex-col gap-1 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.followRedirects !== false}
                onChange={(e) =>
                  updateDraft({
                    followRedirects: e.target.checked ? undefined : false,
                  })
                }
                className="accent-orange-500"
              />
              Follow redirects
            </label>
            <p className="pl-6 text-xs text-zinc-500">
              When off, a 3xx response is shown as is, with its Location and
              cookies. When on, cookies set along the way are still listed.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
