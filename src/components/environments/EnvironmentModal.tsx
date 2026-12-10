"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Plus, Trash2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import KeyValueEditor from "@/components/ui/KeyValueEditor";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Manage environments and their {{variable}} key-value pairs. */
export default function EnvironmentModal({ open, onClose }: Props) {
  const environments = useAppStore((s) => s.environments);
  const activeId = useAppStore((s) => s.activeEnvironmentId);
  const setActive = useAppStore((s) => s.setActiveEnvironment);
  const addEnvironment = useAppStore((s) => s.addEnvironment);
  const updateEnvironment = useAppStore((s) => s.updateEnvironment);
  const deleteEnvironment = useAppStore((s) => s.deleteEnvironment);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const selected =
    environments.find((e) => e.id === selectedId) ??
    environments.find((e) => e.id === activeId) ??
    environments[0];

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      aria-label="Manage environments"
      className="m-auto h-[70vh] w-[min(56rem,92vw)] rounded-lg border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
          <h2 className="font-semibold">Environments</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <nav className="flex w-56 shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800">
            <ul className="flex-1 overflow-auto p-2">
              {environments.map((env) => (
                <li key={env.id}>
                  <button
                    onClick={() => setSelectedId(env.id)}
                    className={cn(
                      "flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm",
                      selected?.id === env.id
                        ? "bg-orange-500/10 font-medium"
                        : "hover:bg-zinc-100 dark:hover:bg-zinc-900",
                    )}
                  >
                    <span className="truncate">{env.name || "Untitled"}</span>
                    {env.id === activeId && (
                      <Check
                        className="h-3.5 w-3.5 text-emerald-500"
                        aria-label="Active"
                      />
                    )}
                  </button>
                </li>
              ))}
            </ul>
            <button
              onClick={() => setSelectedId(addEnvironment("New environment"))}
              className="m-2 flex items-center justify-center gap-1.5 rounded-md border border-dashed border-zinc-300 py-1.5 text-sm text-zinc-600 hover:border-orange-500 dark:border-zinc-700 dark:text-zinc-300"
            >
              <Plus className="h-4 w-4" />
              Add environment
            </button>
          </nav>

          {selected ? (
            <section className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">
              <div className="flex items-center gap-2">
                <input
                  value={selected.name}
                  onChange={(e) =>
                    updateEnvironment(selected.id, { name: e.target.value })
                  }
                  aria-label="Environment name"
                  className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-2.5 py-1.5 text-sm font-medium outline-none focus:border-orange-500 dark:border-zinc-700"
                />
                <button
                  onClick={() =>
                    setActive(selected.id === activeId ? null : selected.id)
                  }
                  className={cn(
                    "rounded-md px-3 py-1.5 text-sm",
                    selected.id === activeId
                      ? "bg-emerald-600 text-white"
                      : "border border-zinc-300 hover:border-orange-500 dark:border-zinc-700",
                  )}
                >
                  {selected.id === activeId ? "Active" : "Set active"}
                </button>
                <button
                  onClick={() => {
                    deleteEnvironment(selected.id);
                    setSelectedId(null);
                  }}
                  aria-label={`Delete ${selected.name}`}
                  className="rounded-md border border-zinc-300 p-1.5 text-zinc-500 hover:border-rose-500 hover:text-rose-500 dark:border-zinc-700"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>
              <KeyValueEditor
                label="Variables"
                keyPlaceholder="Variable"
                valuePlaceholder="Value"
                rows={selected.variables}
                onChange={(variables) =>
                  updateEnvironment(selected.id, { variables })
                }
              />
              <p className="text-xs text-zinc-500">
                Use variables as {"{{name}}"} in the URL, params, headers, auth
                and body. They are replaced with the active environment&apos;s
                values when you send.
              </p>
            </section>
          ) : (
            <p className="m-auto text-sm text-zinc-500">No environments yet.</p>
          )}
        </div>
      </div>
    </dialog>
  );
}
