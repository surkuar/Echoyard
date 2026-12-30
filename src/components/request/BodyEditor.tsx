"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import type { BodyConfig, RawLanguage } from "@/lib/types";
import { beautify } from "@/lib/format";
import { emptyGraphql } from "@/lib/graphql";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import CodeEditor from "@/components/ui/CodeEditor";
import KeyValueEditor from "@/components/ui/KeyValueEditor";
import FilePicker from "@/components/ui/FilePicker";
import { useVariables } from "@/components/ui/useVariables";
import GraphqlEditor from "./GraphqlEditor";

const MODES: { value: BodyConfig["mode"]; label: string }[] = [
  { value: "none", label: "none" },
  { value: "form-data", label: "form-data" },
  { value: "urlencoded", label: "x-www-form-urlencoded" },
  { value: "raw", label: "raw" },
  { value: "binary", label: "binary" },
  { value: "graphql", label: "GraphQL" },
];

export default function BodyEditor() {
  const body = useAppStore((s) => s.draft.body);
  const method = useAppStore((s) => s.draft.method);
  const draftId = useAppStore((s) => s.draft.id);
  const updateDraft = useAppStore((s) => s.updateDraft);
  const [error, setError] = useState<string | null>(null);
  const vars = useVariables();
  const set = (patch: Partial<BodyConfig>) =>
    updateDraft({ body: { ...body, ...patch } });

  const ignored =
    body.mode !== "none" && (method === "GET" || method === "HEAD");

  return (
    <div className="flex h-full flex-col gap-3">
      <div
        className="flex flex-wrap items-center gap-4 text-sm"
        role="radiogroup"
        aria-label="Body type"
      >
        {MODES.map((m) => (
          <label
            key={m.value}
            className="flex cursor-pointer items-center gap-1.5"
          >
            <input
              type="radio"
              name="body-mode"
              checked={body.mode === m.value}
              onChange={() =>
                updateDraft({
                  body: { ...body, mode: m.value },
                  // GraphQL is sent as a POST body.
                  ...(m.value === "graphql" &&
                  (method === "GET" || method === "HEAD")
                    ? { method: "POST" }
                    : {}),
                })
              }
              className="accent-brand-500"
            />
            {m.label}
          </label>
        ))}

        {body.mode === "raw" && (
          <div className="ml-auto flex items-center gap-2">
            <select
              value={body.rawLanguage}
              onChange={(e) =>
                set({ rawLanguage: e.target.value as RawLanguage })
              }
              aria-label="Raw body language"
              className="rounded-md border border-line-strong bg-transparent px-2 py-1 text-xs"
            >
              <option value="json">JSON</option>
              <option value="xml">XML</option>
              <option value="text">Text</option>
            </select>
            {body.rawLanguage !== "text" && (
              <button
                onClick={() => {
                  const out = beautify(body.raw, body.rawLanguage);
                  if (out.ok) {
                    setError(null);
                    set({ raw: out.text });
                  } else setError(out.error);
                }}
                className="flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 text-xs hover:bg-hover"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Beautify {body.rawLanguage.toUpperCase()}
              </button>
            )}
          </div>
        )}
      </div>

      {ignored && (
        <p className="text-xs text-amber-600 dark:text-amber-400">
          {method} requests don&apos;t send a body. Switch the method to send
          it.
        </p>
      )}
      {error && (
        <p className="text-xs text-rose-600 dark:text-rose-400">{error}</p>
      )}

      {body.mode === "none" && (
        <p className="text-sm text-muted">This request does not have a body.</p>
      )}
      {body.mode === "form-data" && (
        <KeyValueEditor
          key={`${draftId}-form`}
          bulkEdit
          files
          variables={vars}
          label="Form data"
          rows={body.formData}
          onChange={(formData) => set({ formData })}
        />
      )}
      {body.mode === "urlencoded" && (
        <KeyValueEditor
          key={`${draftId}-urlencoded`}
          bulkEdit
          variables={vars}
          label="URL-encoded form"
          rows={body.urlencoded}
          onChange={(urlencoded) => set({ urlencoded })}
        />
      )}
      {body.mode === "binary" && (
        <div className="flex flex-col gap-2 text-sm">
          <FilePicker
            file={body.binary}
            onChange={(binary) => set({ binary })}
            label="Body file"
          />
          <p className="text-xs text-muted">
            The file is sent as the whole body, with its type as the
            Content-Type unless you set one in Headers. Picked files aren&apos;t
            kept after a reload.
          </p>
        </div>
      )}
      {body.mode === "graphql" && (
        <GraphqlEditor
          variables={vars}
          value={body.graphql ?? emptyGraphql()}
          onChange={(graphql) => set({ graphql })}
        />
      )}
      {body.mode === "raw" && (
        <div
          className={cn(
            "min-h-40 flex-1 overflow-hidden rounded-md border border-line",
          )}
        >
          <CodeEditor
            variables={vars}
            value={body.raw}
            onChange={(raw) => {
              setError(null);
              set({ raw });
            }}
            language={body.rawLanguage}
            placeholder={
              body.rawLanguage === "json"
                ? '{\n  "name": "{{userName}}"\n}'
                : ""
            }
            aria-label="Raw body"
          />
        </div>
      )}
    </div>
  );
}
