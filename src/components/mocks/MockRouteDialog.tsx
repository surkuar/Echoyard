"use client";

import { useEffect, useRef, useState } from "react";
import { Wand2, X } from "lucide-react";
import { beautify } from "@/lib/format";
import { newMockRoute, normalizePath } from "@/lib/mock";
import { HTTP_METHODS, type MockRoute, type RawLanguage } from "@/lib/types";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import CodeEditor from "@/components/ui/CodeEditor";
import KeyValueEditor from "@/components/ui/KeyValueEditor";

const NEW_SERVER = "__new__";

export type MockRouteTarget =
  /** Edit an existing route. */
  | { kind: "edit"; serverId: string; routeId: string }
  /** Create a route, prefilled, on a server the user picks. */
  | { kind: "create"; serverId?: string; route: Partial<MockRoute> };

const input =
  "w-full rounded-md border border-zinc-300 bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-orange-500 dark:border-zinc-700";

/** Edit a mock route: method, path, status, delay, headers and body. */
export default function MockRouteDialog({
  target,
  onClose,
}: {
  target: MockRouteTarget | null;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const open = target !== null;

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      aria-label={target?.kind === "create" ? "New mock route" : "Mock route"}
      className="m-auto h-[80vh] w-[min(48rem,94vw)] rounded-lg border border-zinc-200 bg-white p-0 text-zinc-900 shadow-2xl backdrop:bg-black/50 dark:border-zinc-800 dark:bg-zinc-950 dark:text-zinc-100"
    >
      {target && <Form target={target} onClose={onClose} />}
    </dialog>
  );
}

function Form({
  target,
  onClose,
}: {
  target: MockRouteTarget;
  onClose: () => void;
}) {
  const servers = useAppStore((s) => s.mockServers);
  const addMockServer = useAppStore((s) => s.addMockServer);
  const addMockRoute = useAppStore((s) => s.addMockRoute);
  const updateMockRoute = useAppStore((s) => s.updateMockRoute);

  const existing =
    target.kind === "edit"
      ? servers
          .find((s) => s.id === target.serverId)
          ?.routes.find((r) => r.id === target.routeId)
      : undefined;

  // Edits are local until Save, so Cancel throws them away.
  const [route, setRoute] = useState<MockRoute>(() =>
    existing
      ? structuredClone(existing)
      : newMockRoute(target.kind === "create" ? target.route : {}),
  );
  const [serverId, setServerId] = useState<string>(
    target.serverId ?? servers[0]?.id ?? NEW_SERVER,
  );
  const [newServerName, setNewServerName] = useState("Mock server");
  const [tab, setTab] = useState<"Body" | "Headers">("Body");
  const [error, setError] = useState<string | null>(null);

  const patch = (p: Partial<MockRoute>) => setRoute((r) => ({ ...r, ...p }));

  const save = () => {
    const status = Number(route.status);
    if (!Number.isInteger(status) || status < 200 || status > 599) {
      setError("Status must be a whole number from 200 to 599.");
      return;
    }
    const final: MockRoute = {
      ...route,
      path: normalizePath(route.path || "/"),
      status,
      delayMs: Math.max(0, Math.round(Number(route.delayMs) || 0)),
    };
    if (target.kind === "edit") {
      const { id, ...rest } = final;
      updateMockRoute(target.serverId, id, rest);
    } else {
      const sid =
        serverId === NEW_SERVER
          ? addMockServer(newServerName.trim() || "Mock server")
          : serverId;
      addMockRoute(sid, final);
    }
    onClose();
  };

  if (target.kind === "edit" && !existing) {
    return <p className="p-6 text-sm text-zinc-500">This route was deleted.</p>;
  }

  return (
    <form
      className="flex h-full flex-col"
      onSubmit={(e) => {
        e.preventDefault();
        save();
      }}
    >
      <div className="flex items-center justify-between border-b border-zinc-200 px-4 py-3 dark:border-zinc-800">
        <h2 className="font-semibold">
          {target.kind === "create" ? "New mock route" : "Edit mock route"}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close"
          className="rounded p-1 hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto p-4">
        {target.kind === "create" && (
          <div className="flex gap-2">
            <label className="flex flex-1 flex-col gap-1 text-sm">
              <span className="text-zinc-500">Mock server</span>
              <select
                value={serverId}
                onChange={(e) => setServerId(e.target.value)}
                aria-label="Mock server"
                className={input}
              >
                {servers.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
                <option value={NEW_SERVER}>+ New mock server</option>
              </select>
            </label>
            {serverId === NEW_SERVER && (
              <label className="flex flex-1 flex-col gap-1 text-sm">
                <span className="text-zinc-500">New server name</span>
                <input
                  value={newServerName}
                  onChange={(e) => setNewServerName(e.target.value)}
                  aria-label="New server name"
                  className={input}
                />
              </label>
            )}
          </div>
        )}

        <label className="flex flex-col gap-1 text-sm">
          <span className="text-zinc-500">Name (optional)</span>
          <input
            value={route.name}
            onChange={(e) => patch({ name: e.target.value })}
            placeholder="e.g. Get user"
            className={input}
          />
        </label>

        <div className="flex gap-2">
          <label className="flex w-32 flex-col gap-1 text-sm">
            <span className="text-zinc-500">Method</span>
            <select
              value={route.method}
              onChange={(e) =>
                patch({ method: e.target.value as MockRoute["method"] })
              }
              aria-label="Mock method"
              className={input}
            >
              <option value="ANY">ANY</option>
              {HTTP_METHODS.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-1 flex-col gap-1 text-sm">
            <span className="text-zinc-500">Path</span>
            <input
              value={route.path}
              onChange={(e) => patch({ path: e.target.value })}
              placeholder="/users/:id"
              aria-label="Mock path"
              className={cn(input, "font-mono")}
            />
          </label>
          <label className="flex w-24 flex-col gap-1 text-sm">
            <span className="text-zinc-500">Status</span>
            <input
              type="number"
              min={200}
              max={599}
              value={route.status}
              onChange={(e) => patch({ status: Number(e.target.value) })}
              aria-label="Mock status"
              className={input}
            />
          </label>
          <label className="flex w-28 flex-col gap-1 text-sm">
            <span className="text-zinc-500">Delay (ms)</span>
            <input
              type="number"
              min={0}
              max={30000}
              step={100}
              value={route.delayMs}
              onChange={(e) => patch({ delayMs: Number(e.target.value) })}
              aria-label="Mock delay"
              className={input}
            />
          </label>
        </div>

        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={route.enabled}
            onChange={(e) => patch({ enabled: e.target.checked })}
            className="accent-orange-500"
          />
          Enabled
        </label>

        <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800">
          <div role="tablist" className="flex gap-4 text-sm">
            {(["Body", "Headers"] as const).map((t) => (
              <button
                key={t}
                type="button"
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
                className={cn(
                  "py-2",
                  tab === t
                    ? "border-b-2 border-orange-500 font-medium"
                    : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
                )}
              >
                {t}
                {t === "Headers" &&
                  route.headers.length > 0 &&
                  ` (${route.headers.length})`}
              </button>
            ))}
          </div>
          {tab === "Body" && (
            <div className="flex items-center gap-2 text-xs">
              <select
                value={route.bodyLanguage}
                onChange={(e) =>
                  patch({ bodyLanguage: e.target.value as RawLanguage })
                }
                aria-label="Mock body language"
                className="rounded border border-zinc-300 bg-transparent px-1.5 py-0.5 dark:border-zinc-700"
              >
                <option value="json">JSON</option>
                <option value="xml">XML</option>
                <option value="text">Text</option>
              </select>
              <button
                type="button"
                onClick={() => {
                  const r = beautify(route.body, route.bodyLanguage);
                  if (r.ok) patch({ body: r.text });
                }}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <Wand2 className="h-3.5 w-3.5" />
                Beautify
              </button>
            </div>
          )}
        </div>

        {tab === "Body" ? (
          <div className="min-h-48 flex-1 rounded-md border border-zinc-200 dark:border-zinc-800">
            <CodeEditor
              value={route.body}
              onChange={(body) => patch({ body })}
              language={route.bodyLanguage}
              placeholder={'{ "id": "{{params.id}}" }'}
              aria-label="Mock response body"
            />
          </div>
        ) : (
          <KeyValueEditor
            label="Mock response headers"
            keyPlaceholder="Header"
            valuePlaceholder="Value"
            rows={route.headers}
            onChange={(headers) => patch({ headers })}
          />
        )}

        <p className="text-xs text-zinc-500">
          Paths can capture segments with <code>:name</code> and the rest with a
          final <code>*</code>. In the body and header values you can use{" "}
          <code>{"{{params.id}}"}</code>, <code>{"{{query.page}}"}</code>,{" "}
          <code>{"{{headers.x-api-key}}"}</code>,{" "}
          <code>{"{{body.field}}"}</code>, <code>{"{{$uuid}}"}</code>,{" "}
          <code>{"{{$timestamp}}"}</code> and <code>{"{{$isoDate}}"}</code>.
        </p>
      </div>

      <div className="flex items-center justify-end gap-2 border-t border-zinc-200 px-4 py-3 dark:border-zinc-800">
        {error && (
          <p role="alert" className="mr-auto text-sm text-rose-500">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={onClose}
          className="rounded-md border border-zinc-300 px-3 py-1.5 text-sm dark:border-zinc-700"
        >
          Cancel
        </button>
        <button
          type="submit"
          className="rounded-md bg-orange-500 px-3 py-1.5 text-sm font-medium text-white hover:bg-orange-600"
        >
          {target.kind === "create" ? "Create mock" : "Save"}
        </button>
      </div>
    </form>
  );
}
