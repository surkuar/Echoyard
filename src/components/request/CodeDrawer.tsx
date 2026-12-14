"use client";
import { withEffectiveAuth } from "@/lib/auth";

import { useEffect, useMemo, useState } from "react";
import { Check, Copy, X } from "lucide-react";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import { resolveOAuth, tokenKey, withTokenHeader } from "@/lib/oauth2";
import {
  generateSnippet,
  isSnippetLanguage,
  SNIPPET_LANGUAGES,
} from "@/lib/codegen";
import {
  layeredVariableMap,
  layersHaveSecrets,
  variableLayers,
} from "@/lib/variables";
import { selectActiveEnvironment, useAppStore } from "@/store/useAppStore";
import CodeEditor from "@/components/ui/CodeEditor";

/** Slide-over panel with code snippets for the open request, in many languages. */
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
  const globals = useAppStore((s) => s.globals);
  const runtime = useAppStore((s) => s.runtimeVariables);
  const tokens = useAppStore((s) => s.oauthTokens);
  const stored = useAppStore((s) => s.snippetLanguage);
  const setLang = useAppStore((s) => s.setSnippetLanguage);
  // A language saved by another version of the app falls back to cURL.
  const lang = isSnippetLanguage(stored) ? stored : "curl";
  const [resolve, setResolve] = useState(true);
  const [withSecrets, setWithSecrets] = useState(false);
  const [copied, setCopied] = useState(false);

  const layers = useMemo(
    () =>
      variableLayers({
        globals,
        collections,
        environment: env,
        nodeId: draft.savedId,
        requestVariables: draft.variables,
        // What scripts set is often a token, so it counts as a secret.
        runtimeVariables: withSecrets ? runtime : undefined,
      }),
    [
      globals,
      collections,
      env,
      draft.savedId,
      draft.variables,
      runtime,
      withSecrets,
    ],
  );

  const code = useMemo(() => {
    // Secret values stay as {{name}} unless asked for.
    const vars = resolve
      ? layeredVariableMap(layers, withSecrets ? "include" : "omit")
      : {};
    const sent = withEffectiveAuth(draft, collections);
    let request = buildProxyRequest(sent, vars);
    if (sent.auth.type === "oauth2") {
      // The token is as secret as anything: shown only when asked for.
      const real = layeredVariableMap(layers, "include");
      request = withTokenHeader(
        request,
        withSecrets
          ? tokens[tokenKey(resolveOAuth(sent.auth, real))]
          : undefined,
      );
    }
    return generateSnippet(lang, request);
  }, [draft, collections, layers, lang, resolve, withSecrets, tokens]);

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
        <select
          aria-label="Language"
          value={lang}
          onChange={(e) =>
            isSnippetLanguage(e.target.value) && setLang(e.target.value)
          }
          className="rounded-md border border-line-strong bg-transparent px-2 py-1"
        >
          {SNIPPET_LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-fg-soft">
          <input
            type="checkbox"
            checked={resolve}
            onChange={(e) => setResolve(e.target.checked)}
            className="accent-brand-500"
          />
          Resolve variables
        </label>
        {resolve && layersHaveSecrets(layers) && (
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
