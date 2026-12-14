"use client";

import { useMemo, useState } from "react";
import { BookOpen, Download, Sparkles } from "lucide-react";
import { beautifyJson } from "@/lib/format";
import { chosenOperation, operationNames } from "@/lib/graphql";
import type { GraphqlBody } from "@/lib/types";
import type { VariableMap } from "@/lib/variables";
import { schemaKey, useAppStore } from "@/store/useAppStore";
import CodeEditor from "@/components/ui/CodeEditor";
import { schemaCompletion } from "./graphqlCompletion";
import GraphqlDocs from "./GraphqlDocs";

const BUTTON =
  "flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 hover:bg-hover disabled:opacity-50";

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
  const key = useAppStore((s) => schemaKey(s.draft, s.activeEnvironmentId));
  const fetched = useAppStore((s) => s.graphqlSchemas[key]);
  const fetchSchema = useAppStore((s) => s.fetchGraphqlSchema);
  const hasUrl = useAppStore((s) => !!s.draft.url.trim());
  const [docs, setDocs] = useState(false);
  const schema = fetched?.schema;
  const completion = useMemo(
    () => (schema ? schemaCompletion(schema) : undefined),
    [schema],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-xs">
        <span className="mr-auto font-medium text-muted">Query</span>
        {schema && (
          <>
            <span className="text-muted">
              Schema: {schema.types.length} types
            </span>
            <button
              type="button"
              aria-pressed={docs}
              onClick={() => setDocs((d) => !d)}
              className={BUTTON}
            >
              <BookOpen className="h-3.5 w-3.5" />
              Docs
            </button>
          </>
        )}
        <button
          type="button"
          disabled={!hasUrl || fetched?.loading}
          onClick={() => void fetchSchema(useAppStore.getState().draft)}
          className={BUTTON}
        >
          <Download className="h-3.5 w-3.5" />
          {fetched?.loading
            ? "Fetching…"
            : schema
              ? "Refresh schema"
              : "Fetch schema"}
        </button>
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
      {fetched?.error && (
        <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
          {fetched.error}
        </p>
      )}
      <div className="flex min-h-32 flex-2 gap-2">
        <div className="min-w-0 flex-1 overflow-hidden rounded-md border border-line">
          <CodeEditor
            variables={variables}
            extra={completion}
            value={value.query}
            onChange={(query) => set({ query })}
            language="graphql"
            placeholder={"query {\n  viewer {\n    name\n  }\n}"}
            aria-label="GraphQL query"
          />
        </div>
        {schema && docs && (
          <div className="w-2/5 min-w-48 overflow-hidden rounded-md border border-line">
            <GraphqlDocs key={key} schema={schema} />
          </div>
        )}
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
