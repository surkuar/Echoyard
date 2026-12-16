"use client";

import { useState } from "react";
import { renderMarkdown } from "@/lib/markdown";
import { cn } from "@/lib/utils";
import CodeEditor from "./CodeEditor";

/** Markdown docs, written in one view and read in the other (#93). */
export default function DocsEditor({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  // Docs that exist open to be read; an empty box opens to be written.
  const [view, setView] = useState<"write" | "preview">(() =>
    value ? "preview" : "write",
  );
  return (
    <div className="flex h-full min-h-48 flex-col gap-2">
      <div className="flex self-start rounded-md bg-hover p-0.5 text-xs">
        {(["write", "preview"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            aria-pressed={view === v}
            className={cn(
              "rounded px-2 py-0.5 capitalize",
              view === v
                ? "bg-thumb font-medium text-fg shadow-sm"
                : "text-muted hover:text-fg",
            )}
          >
            {v}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto rounded-md border border-line">
        {view === "write" ? (
          <CodeEditor
            value={value}
            onChange={onChange}
            language="markdown"
            placeholder="Describe this in Markdown"
            aria-label="Docs"
          />
        ) : value.trim() ? (
          <div
            className="ey-markdown p-3 text-sm"
            aria-label="Docs preview"
            // renderMarkdown escapes raw HTML and refuses script links.
            dangerouslySetInnerHTML={{ __html: renderMarkdown(value) }}
          />
        ) : (
          <p className="p-3 text-sm text-muted">Nothing written yet.</p>
        )}
      </div>
    </div>
  );
}
