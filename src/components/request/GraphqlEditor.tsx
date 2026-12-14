"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import { beautifyJson } from "@/lib/format";
import { chosenOperation, operationNames } from "@/lib/graphql";
import type { GraphqlBody } from "@/lib/types";
import type { VariableMap } from "@/lib/variables";
import CodeEditor from "@/components/ui/CodeEditor";

/** The query and variables editors of the GraphQL body mode. */
export default function GraphqlEditor({
  value,
  onChange,
  variables,
}: {
  value: GraphqlBody;
  onChange: (value: GraphqlBody) => void;
  variables: VariableMap;
}) {
  const set = (patch: Partial<GraphqlBody>) => onChange({ ...value, ...patch });
  const names = operationNames(value.query);
  // Only reported after Beautify or on leaving the editor, not while typing.
  const [checked, setChecked] = useState(false);
  const result = beautifyJson(value.variables);

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-muted">Query</span>
        {names.length > 1 && (
          <label className="flex items-center gap-1.5 text-muted">
            Operation
            <select
              value={chosenOperation(value)}
              onChange={(e) => set({ operationName: e.target.value })}
              className="rounded-md border border-line-strong bg-transparent px-2 py-1 text-fg"
            >
              {[...new Set(names)].map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      <div className="min-h-32 flex-2 overflow-hidden rounded-md border border-line">
        <CodeEditor
          variables={variables}
          value={value.query}
          onChange={(query) => set({ query })}
          language="graphql"
          placeholder={"query {\n  viewer {\n    name\n  }\n}"}
          aria-label="GraphQL query"
        />
      </div>
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-muted">Variables (JSON)</span>
        <button
          onClick={() => {
            setChecked(true);
            if (result.ok) set({ variables: result.text });
          }}
          className="flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 hover:bg-hover"
        >
          <Sparkles className="h-3.5 w-3.5" />
          Beautify variables
        </button>
      </div>
      <div
        className="min-h-24 flex-1 overflow-hidden rounded-md border border-line"
        onBlur={() => setChecked(true)}
        onFocus={() => setChecked(false)}
      >
        <CodeEditor
          variables={variables}
          value={value.variables}
          onChange={(text) => set({ variables: text })}
          language="json"
          placeholder={'{\n  "id": "{{userId}}"\n}'}
          aria-label="GraphQL variables"
        />
      </div>
      {checked && !result.ok && (
        <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
          {result.error}
        </p>
      )}
    </div>
  );
}
