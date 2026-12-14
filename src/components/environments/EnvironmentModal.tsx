"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Download, Plus, Trash2, Upload, X } from "lucide-react";
import { downloadJson, safeFilename } from "@/lib/download";
import { MAX_IMPORT_BYTES } from "@/lib/formats/detect";
import {
  fromPostmanEnvironment,
  toPostmanEnvironment,
} from "@/lib/formats/postmanEnvironment";
import { cn } from "@/lib/utils";
import { hasSecrets } from "@/lib/variables";
import { useAppStore } from "@/store/useAppStore";
import KeyValueEditor from "@/components/ui/KeyValueEditor";

interface Props {
  open: boolean;
  onClose: () => void;
}

/** Stands for the globals in the environment list. */
const GLOBALS = "globals";

/** Manage globals, environments and their {{variable}} key-value pairs. */
export default function EnvironmentModal({ open, onClose }: Props) {
  const environments = useAppStore((s) => s.environments);
  const activeId = useAppStore((s) => s.activeEnvironmentId);
  const setActive = useAppStore((s) => s.setActiveEnvironment);
  const addEnvironment = useAppStore((s) => s.addEnvironment);
  const updateEnvironment = useAppStore((s) => s.updateEnvironment);
  const deleteEnvironment = useAppStore((s) => s.deleteEnvironment);
  const importEnvironment = useAppStore((s) => s.importEnvironment);
  const mockServers = useAppStore((s) => s.mockServers);
  const globals = useAppStore((s) => s.globals);
  const setGlobals = useAppStore((s) => s.setGlobals);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  /** Id of the environment whose delete is waiting for confirmation. */
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [exportSecrets, setExportSecrets] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  /** Result of the last environment import. */
  const [notice, setNotice] = useState<{
    ok: boolean;
    lines: string[];
  } | null>(null);

  const onImportFile = async (file: File) => {
    try {
      if (file.size > MAX_IMPORT_BYTES)
        throw new Error(
          `It's too big (the limit is ${MAX_IMPORT_BYTES / 1024 / 1024} MB).`,
        );
      let json: unknown;
      try {
        json = JSON.parse(await file.text());
      } catch {
        throw new Error("The file isn't valid JSON.");
      }
      const { name, variables, warnings } = fromPostmanEnvironment(json);
      const env = importEnvironment(name, variables);
      setSelectedId(env.id);
      setNotice({
        ok: true,
        lines: [
          `Imported "${env.name}" with ${variables.length} ${variables.length === 1 ? "variable" : "variables"}.`,
          ...warnings,
        ],
      });
    } catch (err) {
      setNotice({
        ok: false,
        lines: [`Couldn't import ${file.name}. ${(err as Error).message}`],
      });
    }
  };

  const noticeBox = notice && (
    <div
      role="status"
      className={cn(
        "relative rounded-md border px-3 py-2 pr-7 text-sm",
        notice.ok
          ? "border-emerald-500/40 bg-emerald-500/10"
          : "border-rose-500/40 bg-rose-500/10",
      )}
    >
      {notice.lines.map((l, i) => (
        <p key={i}>{l}</p>
      ))}
      <button
        onClick={() => setNotice(null)}
        aria-label="Dismiss"
        className="absolute top-1.5 right-1.5 text-muted"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const selected =
    selectedId === GLOBALS
      ? undefined
      : (environments.find((e) => e.id === selectedId) ??
        environments.find((e) => e.id === activeId) ??
        environments[0]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      aria-label="Manage environments"
      className="m-auto h-[70vh] w-[min(56rem,92vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center justify-between border-b border-line px-4 py-3">
          <h2 className="font-semibold">Environments</h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 hover:bg-hover"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1">
          <nav className="flex w-56 shrink-0 flex-col border-r border-line">
            <div className="border-b border-line p-2">
              <button
                onClick={() => setSelectedId(GLOBALS)}
                className={cn(
                  "w-full rounded px-2 py-1.5 text-left text-sm",
                  !selected ? "bg-brand-500/10 font-medium" : "hover:bg-hover",
                )}
              >
                Globals
              </button>
            </div>
            <ul className="flex-1 overflow-auto p-2">
              {environments.map((env) => (
                <li key={env.id}>
                  <button
                    onClick={() => setSelectedId(env.id)}
                    className={cn(
                      "flex w-full items-center justify-between rounded px-2 py-1.5 text-left text-sm",
                      selected?.id === env.id
                        ? "bg-brand-500/10 font-medium"
                        : "hover:bg-hover",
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
              className="m-2 flex items-center justify-center gap-1.5 rounded-md border border-dashed border-line-strong py-1.5 text-sm text-fg-soft hover:bg-hover"
            >
              <Plus className="h-4 w-4" />
              Add environment
            </button>
            <button
              onClick={() => fileRef.current?.click()}
              title="Import a Postman environment (.postman_environment.json)"
              className="mx-2 mb-2 flex items-center justify-center gap-1.5 rounded-md border border-line-strong py-1.5 text-sm text-fg-soft hover:bg-hover"
            >
              <Upload className="h-4 w-4" />
              Import
            </button>
            <input
              ref={fileRef}
              type="file"
              accept=".json,application/json"
              aria-label="Import environment file"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) void onImportFile(file);
                e.target.value = "";
              }}
            />
          </nav>

          {selected ? (
            <section className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">
              {noticeBox}
              <div className="flex items-center gap-2">
                <input
                  value={selected.name}
                  onChange={(e) =>
                    updateEnvironment(selected.id, { name: e.target.value })
                  }
                  aria-label="Environment name"
                  className="min-w-0 flex-1 rounded-md border border-line-strong bg-transparent px-2.5 py-1.5 text-sm font-medium outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
                />
                <button
                  onClick={() =>
                    setActive(selected.id === activeId ? null : selected.id)
                  }
                  className={cn(
                    "rounded-md px-3 py-1.5 text-sm",
                    selected.id === activeId
                      ? "bg-emerald-600 text-white"
                      : "border border-line-strong hover:bg-hover",
                  )}
                >
                  {selected.id === activeId ? "Active" : "Set active"}
                </button>
                <button
                  onClick={() =>
                    downloadJson(
                      `${safeFilename(selected.name || "environment")}.postman_environment.json`,
                      toPostmanEnvironment(selected, {
                        includeSecrets: exportSecrets,
                      }),
                    )
                  }
                  aria-label={`Export ${selected.name}`}
                  title={
                    hasSecrets(selected) && !exportSecrets
                      ? "Download as a Postman environment file, without secret values"
                      : "Download as a Postman environment file"
                  }
                  className="rounded-md border border-line-strong p-1.5 text-muted hover:bg-hover hover:text-fg"
                >
                  <Download className="h-4 w-4" />
                </button>
                {confirmDelete === selected.id ? (
                  <span className="flex items-center gap-1 text-sm">
                    <span className="text-muted">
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
                      className="px-1.5 py-1.5 text-muted"
                    >
                      Cancel
                    </button>
                  </span>
                ) : (
                  <button
                    onClick={() => setConfirmDelete(selected.id)}
                    aria-label={`Delete ${selected.name}`}
                    className="rounded-md border border-line-strong p-1.5 text-muted hover:border-rose-500 hover:text-rose-500"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
              <KeyValueEditor
                secrets
                label="Variables"
                keyPlaceholder="Variable"
                valuePlaceholder="Value"
                rows={selected.variables}
                onChange={(variables) =>
                  updateEnvironment(selected.id, { variables })
                }
              />
              {hasSecrets(selected) && (
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={exportSecrets}
                    onChange={(e) => setExportSecrets(e.target.checked)}
                    className="accent-brand-500"
                  />
                  Include secret values when exporting this environment
                </label>
              )}
              <p className="text-xs text-muted">
                Use variables as {"{{name}}"} in the URL, params, headers, auth
                and body. They are replaced with the active environment&apos;s
                values when you send. Click the lock on a row to make it secret:
                its value is masked, and left out of exports, backups and code
                snippets unless you ask for it.
              </p>

              <fieldset className="mt-2 flex flex-col gap-2 rounded-md border border-line p-3">
                <legend className="px-1 text-sm font-medium">Mocking</legend>
                <label className="flex items-center gap-2 text-sm">
                  <span className="shrink-0 text-muted">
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
                    className="min-w-0 flex-1 rounded-md border border-line-strong bg-transparent px-2 py-1 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20"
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
                    className="accent-brand-500"
                  />
                  Send requests that no mock route matches to the real API
                </label>
                <p className="text-xs text-muted">
                  Mock routes match on method and path only, so{" "}
                  <code>{"{{baseUrl}}"}/users/1</code> is answered by a{" "}
                  <code>GET /users/1</code> or <code>GET /users/:id</code>{" "}
                  route. Add routes in the Mocks tab of the sidebar.
                </p>
              </fieldset>
            </section>
          ) : (
            <section className="flex min-w-0 flex-1 flex-col gap-3 overflow-auto p-4">
              {noticeBox}
              <h3 className="text-sm font-medium">Global variables</h3>
              <KeyValueEditor
                secrets
                label="Global variables"
                keyPlaceholder="Variable"
                valuePlaceholder="Value"
                rows={globals}
                onChange={setGlobals}
              />
              <p className="text-xs text-muted">
                Every request sees these, whichever environment is active.
                Collections, environments, folders and requests override them.
              </p>
            </section>
          )}
        </div>
      </div>
    </dialog>
  );
}
