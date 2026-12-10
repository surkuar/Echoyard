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
  const mockServers = useAppStore((s) => s.mockServers);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Id of the environment whose delete is waiting for confirmation. */
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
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
                {confirmDelete === selected.id ? (
                  <span className="flex items-center gap-1 text-sm">
                    <span className="text-zinc-500">
                      Delete with {selected.variables.length}{" "}
                      {selected.variables.length === 1
                        ? "variable"
                        : "variables"}
                      ?
                    </span>
                    <button
                      onClick={() => {
                        deleteEnvironment(selected.id);
                        setSelectedId(null);
                        setConfirmDelete(null);
                      }}
                      className="rounded-md bg-rose-600 px-2 py-1.5 text-white"
                    >
                      Delete
                    </button>
                    <button
                      onClick={() => setConfirmDelete(null)}
                      className="px-1.5 py-1.5 text-zinc-500"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirmDelete(selected.id)}
                    aria-label={`Delete ${selected.name}`}
                    className="rounded-md border border-zinc-300 p-1.5 text-zinc-500 hover:border-rose-500 hover:text-rose-500 dark:border-zinc-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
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

              <fieldset className="mt-2 flex flex-col gap-2 rounded-md border border-zinc-200 p-3 dark:border-zinc-800">
                <legend className="px-1 text-sm font-medium">Mocking</legend>
                <label className="flex items-center gap-2 text-sm">
                  <span className="shrink-0 text-zinc-500">
                    Answer requests with
                  </span>
                  <select
                    value={selected.mock?.serverId ?? ""}
                    onChange={(e) =>
                      updateEnvironment(selected.id, {
                        mock: {
                          passthrough: selected.mock?.passthrough ?? false,
                          serverId: e.target.value || null,
                        },
                      })
                    }
                    aria-label="Mock server"
                    className="min-w-0 flex-1 rounded-md border border-zinc-300 bg-transparent px-2 py-1 text-sm outline-none focus:border-orange-500 dark:border-zinc-700"
                  >
                    <option value="">The real API (mocking off)</option>
                    {mockServers.map((m) => (
                      <option key={m.id} value={m.id}>
                        Mock server: {m.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label
                  className={cn(
                    "flex items-center gap-2 text-sm",
                    !selected.mock?.serverId && "opacity-50",
                  )}
                >
                  <input
                    type="checkbox"
                    disabled={!selected.mock?.serverId}
                    checked={selected.mock?.passthrough ?? false}
                    onChange={(e) =>
                      updateEnvironment(selected.id, {
                        mock: {
                          serverId: selected.mock?.serverId ?? null,
                          passthrough: e.target.checked,
                        },
                      })
                    }
                    className="accent-orange-500"
                  />
                  Send requests that no mock route matches to the real API
                </label>
                <p className="text-xs text-zinc-500">
                  Mock routes match on method and path only, so{" "}
                  <code>{"{{baseUrl}}"}/users/1</code> is answered by a{" "}
                  <code>GET /users/1</code> or <code>GET /users/:id</code>{" "}
                  route. Add routes in the Mocks tab of the sidebar.
                </p>
              </fieldset>
            </section>
          ) : (
            <p className="m-auto text-sm text-zinc-500">No environments yet.</p>
          )}
        </div>
      </div>
    </dialog>
  );
}
