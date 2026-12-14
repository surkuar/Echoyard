"use client";

import { useState } from "react";
import CodeEditor from "@/components/ui/CodeEditor";
import type { Scripts } from "@/lib/types";
import { cn } from "@/lib/utils";

const PHASES = [
  {
    id: "pre",
    label: "Before request",
    example: 'req.setHeader("X-Time", String(Date.now()));',
  },
  {
    id: "post",
    label: "After response",
    example: 'vars.set("token", res.json().token);',
  },
] as const;

/** The JavaScript run before a request and after its response (#47). */
export default function ScriptsEditor({
  scripts,
  onChange,
}: {
  scripts: Scripts;
  onChange: (scripts: Scripts) => void;
}) {
  const [phase, setPhase] = useState<"pre" | "post">("pre");
  const current = PHASES.find((p) => p.id === phase)!;
  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-line-faint px-3 py-1.5">
        <div className="flex rounded-md bg-hover p-0.5 text-xs">
          {PHASES.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={phase === p.id}
              onClick={() => setPhase(p.id)}
              className={cn(
                "rounded px-2 py-0.5",
                phase === p.id
                  ? "bg-thumb font-medium text-fg shadow-sm"
                  : "text-muted hover:text-fg",
              )}
            >
              {p.label}
              {scripts[p.id] && <span className="ml-1 text-brand-500">•</span>}
            </button>
          ))}
        </div>
        <span className="text-xs text-muted">
          {phase === "pre" ? "req" : "req, res"}, env, vars, test, console
        </span>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <CodeEditor
          key={phase}
          language="javascript"
          aria-label={`${current.label} script`}
          placeholder={current.example}
          value={scripts[phase] ?? ""}
          onChange={(code) => onChange({ ...scripts, [phase]: code })}
        />
      </div>
    </div>
  );
}
