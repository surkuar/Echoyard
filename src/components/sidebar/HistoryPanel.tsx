"use client";

import { useState } from "react";
import { Trash2 } from "lucide-react";
import type { HistoryEntry } from "@/lib/types";
import { cn, METHOD_COLORS } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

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
  if (e.status >= 500) return "text-rose-500";
  if (e.status >= 400) return "text-orange-500";
  if (e.status >= 300) return "text-sky-500";
  return "text-emerald-500";
}

export default function HistoryPanel() {
  const history = useAppStore((s) => s.history);
  const openHistory = useAppStore((s) => s.openHistory);
  const deleteHistory = useAppStore((s) => s.deleteHistory);
  const clearHistory = useAppStore((s) => s.clearHistory);
  const [confirmClear, setConfirmClear] = useState(false);

  if (history.length === 0) {
    return (
      <p className="m-auto max-w-56 p-6 text-center text-sm text-zinc-500">
        No history yet. Requests you send will appear here.
      </p>
    );
  }

  const groups: { label: string; items: HistoryEntry[] }[] = [];
  for (const h of history) {
    const label = dayLabel(h.sentAt);
    const last = groups[groups.length - 1];
    if (last?.label === label) last.items.push(h);
    else groups.push({ label, items: [h] });
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-zinc-200 px-3 py-1.5 text-xs dark:border-zinc-800">
        <span className="text-zinc-500">{history.length} requests</span>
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
              className="px-1 text-zinc-500"
            >
              Cancel
            </button>
          </span>
        ) : (
          <button
            onClick={() => setConfirmClear(true)}
            className="rounded px-1.5 py-0.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"
          >
            Clear
          </button>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-auto" aria-label="History">
        {groups.map((g) => (
          <section key={g.label}>
            <h3 className="sticky top-0 bg-white/90 px-3 py-1 text-xs font-medium text-zinc-500 backdrop-blur dark:bg-zinc-950/90">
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
                    className="group flex cursor-pointer items-center gap-2 px-3 py-1.5 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-900"
                  >
                    <span
                      className={cn(
                        "w-12 shrink-0 font-mono text-[10px] font-bold",
                        METHOD_COLORS[h.request.method],
                      )}
                    >
                      {h.request.method === "DELETE" ? "DEL" : h.request.method}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-mono">
                        {h.request.url || "(no URL)"}
                      </span>
                      <span className="flex gap-2 text-[10px] text-zinc-500">
                        <span className={statusClass(h)}>
                          {h.error ? "Error" : h.status}
                        </span>
                        {h.timeMs !== undefined && <span>{h.timeMs} ms</span>}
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
                        deleteHistory(h.id);
                      }}
                      aria-label="Delete history entry"
                      className="shrink-0 rounded p-0.5 text-zinc-400 opacity-0 group-hover:opacity-100 hover:text-rose-500 focus:opacity-100"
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
