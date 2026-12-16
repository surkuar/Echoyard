"use client";

import EmptyState from "@/components/ui/EmptyState";
import FilterInput from "@/components/ui/FilterInput";
import { useState } from "react";
import { Download, GitCompareArrows, History, Trash2 } from "lucide-react";
import type { HistoryEntry } from "@/lib/types";
import { cn, methodBadge } from "@/lib/utils";
import { downloadJson } from "@/lib/download";
import { harFilename, toHar } from "@/lib/formats/har";
import { layeredVariableMap, variableLayers } from "@/lib/variables";
import { filterHistory } from "@/lib/search";
import { selectActiveEnvironment, useAppStore } from "@/store/useAppStore";

function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const startOf = (x: Date) =>
    new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((startOf(now) - startOf(d)) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return d.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

function statusClass(e: HistoryEntry): string {
  if (e.error || e.status === undefined) return "text-rose-500";
  // A gRPC code: 0 is success.
  if (e.request.kind === "grpc")
    return e.status ? "text-rose-500" : "text-emerald-500";
  if (e.status >= 500) return "text-rose-500";
  if (e.status >= 400) return "text-orange-500";
  if (e.status >= 300) return "text-sky-500";
  return "text-emerald-500";
}

export default function HistoryPanel() {
  const history = useAppStore((s) => s.history);
  const open = useAppStore((s) => s.openHistory);
  const openHistory = (id: string) => {
    open(id);
    useAppStore.getState().setSidebarDrawerOpen(false);
  };
  const deleteHistory = useAppStore((s) => s.deleteHistory);
  const clearHistory = useAppStore((s) => s.clearHistory);
  const [confirmClear, setConfirmClear] = useState(false);
  const [query, setQuery] = useState("");

  if (history.length === 0) {
    return (
      <EmptyState icon={History} title="No history yet">
        Every request you send is logged here, newest first.
      </EmptyState>
    );
  }

  const groups: { label: string; items: HistoryEntry[] }[] = [];
  const shown = filterHistory(history, query);
  for (const h of shown) {
    const label = dayLabel(h.sentAt);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(h);
    else groups.push({ label, items: [h] });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-3 py-1.5 text-xs">
        <span className="text-muted">
          {query.trim() ? `${shown.length} of ` : ""}
          {history.length} requests
        </span>
        <button
          onClick={() => {
            const s = useAppStore.getState();
            const environment = selectActiveEnvironment(s);
            downloadJson(
              harFilename(),
              toHar(history, ({ request }) =>
                layeredVariableMap(
                  variableLayers({
                    globals: s.globals,
                    collections: s.collections,
                    environment,
                    nodeId: request.savedId,
                    requestVariables: request.variables,
                  }),
                  "omit",
                ),
              ),
            );
          }}
          title="Download these requests, with their status and timing, as a HAR file. Response headers and bodies aren't included."
          className="ml-auto flex items-center gap-1 rounded px-1.5 py-0.5 text-muted hover:bg-hover hover:text-fg"
        >
          <Download className="h-3.5 w-3.5" />
          Export as HAR
        </button>
        {confirmClear ? (
          <span className="flex items-center gap-1">
            <button
              onClick={() => {
                clearHistory();
                setConfirmClear(false);
              }}
              className="rounded bg-rose-600 px-1.5 py-0.5 text-white"
            >
              Clear all
            </button>
            <button
              onClick={() => setConfirmClear(false)}
              className="px-1 text-muted"
            >
              Cancel
            </button>
          </span>
        ) : (
          <button
            onClick={() => setConfirmClear(true)}
            className="rounded px-1.5 py-0.5 text-muted hover:bg-hover hover:text-fg"
          >
            Clear
          </button>
        )}
      </div>

      <FilterInput label="Filter history" value={query} onChange={setQuery} />
      <div className="min-h-0 flex-1 overflow-auto" aria-label="History">
        {shown.length === 0 && (
          <p className="px-3 py-2 text-xs text-muted">No matching requests.</p>
        )}
        {groups.map((g) => (
          <section key={g.label}>
            <h3 className="sticky top-0 bg-panel/90 px-3 py-1.5 text-[11px] font-semibold tracking-wide text-muted uppercase backdrop-blur">
              {g.label}
            </h3>
            <ul>
              {g.items.map((h) => (
                <li key={h.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => openHistory(h.id)}
                    onKeyDown={(e) => e.key === "Enter" && openHistory(h.id)}
                    title={
                      (h.error ?? h.request.url) +
                      (h.bodyDropped
                        ? "\nThe body was too large to keep in history."
                        : "")
                    }
                    className="group flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs hover:bg-hover"
                  >
                    <span
                      className={cn(
                        "w-12 shrink-0 font-mono text-[10px] font-bold",
                        methodBadge(h.request).color,
                      )}
                    >
                      {methodBadge(h.request).label}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono">
                        {h.request.url || "(no URL)"}
                      </span>
                      <span className="flex gap-2 text-[10px] text-muted">
                        <span className={statusClass(h)}>
                          {h.error ? "Error" : h.status}
                        </span>
                        {h.timeMs !== undefined && <span>{h.timeMs} ms</span>}
                        {h.tests && (
                          <span
                            title="Assertions passed"
                            className={
                              h.tests.passed === h.tests.total
                                ? "text-emerald-600 dark:text-emerald-400"
                                : "text-rose-500"
                            }
                          >
                            {h.tests.passed}/{h.tests.total} passed
                          </span>
                        )}
                        <time dateTime={h.sentAt}>
                          {new Date(h.sentAt).toLocaleTimeString(undefined, {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </time>
                      </span>
                    </span>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        useAppStore.getState().compareWith(h.id);
                        useAppStore.getState().setSidebarDrawerOpen(false);
                      }}
                      onKeyDown={(e) => e.stopPropagation()}
                      aria-label="Compare with…"
                      title="Compare with…"
                      className="shrink-0 rounded p-0.5 text-subtle opacity-0 group-hover:opacity-100 hover:text-fg focus:opacity-100"
                    >
                      <GitCompareArrows className="h-3.5 w-3.5" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteHistory(h.id);
                      }}
                      aria-label="Delete history entry"
                      className="shrink-0 rounded p-0.5 text-subtle opacity-0 group-hover:opacity-100 hover:text-rose-500 focus:opacity-100"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
