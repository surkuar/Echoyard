"use client";
import { withEffectiveAuth } from "@/lib/auth";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import {
  generateSnippet,
  SNIPPET_LANGUAGES,
  type SnippetLanguage,
} from "@/lib/codegen";
import { cn } from "@/lib/utils";
import { hasSecrets, variableMap } from "@/lib/variables";
import { selectActiveEnvironment, useAppStore } from "@/store/useAppStore";
import CodeEditor from "@/components/ui/CodeEditor";

/** Slide-over panel with cURL / fetch / Python snippets for the open request. */
export default function CodeDrawer({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const draft = useAppStore((s) => s.draft);
  const env = useAppStore(selectActiveEnvironment);
  const collections = useAppStore((s) => s.collections);
  const [lang, setLang] = useState<SnippetLanguage>("curl");
  const [resolve, setResolve] = useState(true);
  const [withSecrets, setWithSecrets] = useState(false);
  const [copied, setCopied] = useState(false);

  const code = useMemo(() => {
    // Secret values stay as {{name}} unless asked for.
    const vars = resolve
      ? variableMap(env, withSecrets ? "include" : "omit")
      : {};
    return generateSnippet(
      lang,
      buildProxyRequest(withEffectiveAuth(draft, collections), vars),
    );
  }, [draft, collections, env, lang, resolve, withSecrets]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <aside
      aria-label="Code snippet"
      className="fixed top-12 right-0 bottom-0 z-30 flex w-[min(36rem,90vw)] flex-col border-l border-line bg-raised shadow-2xl"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="text-sm font-semibold">Code snippet</h2>
        <button
          onClick={onClose}
          aria-label="Close code snippet"
          className="rounded p-1 hover:bg-hover"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-line px-3 py-2 text-xs">
        <div
          role="tablist"
          aria-label="Language"
          className="flex rounded-md bg-hover p-0.5"
        >
          {SNIPPET_LANGUAGES.map((l) => (
            <button
              key={l.id}
              role="tab"
              aria-selected={lang === l.id}
              onClick={() => setLang(l.id)}
              className={cn(
                "rounded px-2 py-1",
                lang === l.id
                  ? "bg-thumb font-medium text-fg shadow-sm"
                  : "text-muted hover:text-fg",
              )}
            >
              {l.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-fg-soft">
          <input
            type="checkbox"
            checked={resolve}
            onChange={(e) => setResolve(e.target.checked)}
            className="accent-brand-500"
          />
          Resolve variables
        </label>
        {resolve && hasSecrets(env) && (
          <label
            className="flex items-center gap-1.5 text-fg-soft"
            title="Secret variables stay as {{name}} unless this is on"
          >
            <input
              type="checkbox"
              checked={withSecrets}
              onChange={(e) => setWithSecrets(e.target.checked)}
              className="accent-brand-500"
            />
            Include secret values
          </label>
        )}
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="ml-auto flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 hover:bg-hover"
        >
          {copied ? (
            <Check className="h-3.5 w-3.5 text-emerald-500" />
          ) : (
            <Copy className="h-3.5 w-3.5" />
          )}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-auto">
        <CodeEditor
          value={code}
          language="text"
          readOnly
          aria-label="Generated code"
        />
      </div>
    </aside>
  );
}
