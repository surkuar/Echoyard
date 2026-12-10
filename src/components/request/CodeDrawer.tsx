"use client";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import {
  generateSnippet,
  SNIPPET_LANGUAGES,
  type SnippetLanguage,
} from "@/lib/codegen";
import { cn } from "@/lib/utils";
import { variableMap } from "@/lib/variables";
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
  const [lang, setLang] = useState<SnippetLanguage>("curl");
  const [resolve, setResolve] = useState(true);
  const [copied, setCopied] = useState(false);

  const code = useMemo(() => {
    const req = buildProxyRequest(draft, resolve ? variableMap(env) : {});
    return generateSnippet(lang, req);
  }, [draft, env, lang, resolve]);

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
      className="fixed top-12 right-0 bottom-0 z-30 flex w-[min(36rem,90vw)] flex-col border-l border-zinc-200 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-950"
    >
      <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-2 dark:border-zinc-800">
        <h2 className="text-sm font-semibold">Code snippet</h2>
        <button
          onClick={onClose}
          aria-label="Close code snippet"
          className="rounded p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex flex-wrap items-center gap-2 border-b border-zinc-200 px-3 py-2 text-xs dark:border-zinc-800">
        <div
          role="tablist"
          aria-label="Language"
          className="flex overflow-hidden rounded-md border border-zinc-200 dark:border-zinc-800"
        >
          {SNIPPET_LANGUAGES.map((l) => (
            <button
              key={l.id}
              role="tab"
              aria-selected={lang === l.id}
              onClick={() => setLang(l.id)}
              className={cn(
                "px-2 py-1",
                lang === l.id
                  ? "bg-orange-500 text-white"
                  : "hover:bg-zinc-100 dark:hover:bg-zinc-800",
              )}
            >
              {l.label}
            </button>
          ))}
        </div>
        <label className="flex items-center gap-1.5 text-zinc-600 dark:text-zinc-300">
          <input
            type="checkbox"
            checked={resolve}
            onChange={(e) => setResolve(e.target.checked)}
            className="accent-orange-500"
          />
          Resolve variables
        </label>
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(code);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="ml-auto flex items-center gap-1 rounded-md border border-zinc-300 px-2 py-1 hover:border-orange-500 dark:border-zinc-700"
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
