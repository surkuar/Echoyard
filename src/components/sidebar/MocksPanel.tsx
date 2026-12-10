"use client";

import { useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Link,
  Pencil,
  Plus,
  Server,
  Trash2,
  X,
} from "lucide-react";
import { mockServerUrl, uniqueSlug, slugify } from "@/lib/mock";
import type { HttpMethod, MockServer } from "@/lib/types";
import { cn, METHOD_COLORS } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import Menu from "@/components/ui/Menu";
import MockRouteDialog, {
  type MockRouteTarget,
} from "@/components/mocks/MockRouteDialog";

type Editing = { id: string; field: "name" | "slug" } | null;

/** Sidebar list of mock servers and their routes. */
export default function MocksPanel() {
  const servers = useAppStore((s) => s.mockServers);
  const loaded = useAppStore((s) => s.mocksLoaded);
  const error = useAppStore((s) => s.mockError);
  const addMockServer = useAppStore((s) => s.addMockServer);
  const [editing, setEditing] = useState<Editing>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [dialog, setDialog] = useState<MockRouteTarget | null>(null);

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-zinc-200 px-2 py-1.5 dark:border-zinc-800">
        <button
          onClick={() => {
            const id = addMockServer("New mock server");
            setEditing({ id, field: "name" });
          }}
          className="flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-zinc-100 dark:hover:bg-zinc-800"
        >
          <Plus className="h-3.5 w-3.5" />
          New mock server
        </button>
      </div>

      {error && <ErrorNotice message={error} />}

      {!loaded ? (
        <p className="m-auto text-sm text-zinc-500">Loading mocks…</p>
      ) : servers.length === 0 ? (
        <p className="m-auto max-w-60 p-6 text-center text-sm text-zinc-500">
          No mock servers yet. Create one and add routes, or send a request and
          click <strong>Mock</strong> on its response. Then pick the server for
          an environment to answer its requests with mocks.
        </p>
      ) : (
        <ul aria-label="Mock servers" className="flex-1 overflow-auto py-1">
          {servers.map((server) => (
            <ServerItem
              key={server.id}
              server={server}
              open={!collapsed.has(server.id)}
              onToggle={() => toggle(server.id)}
              editing={editing?.id === server.id ? editing.field : null}
              setEditing={setEditing}
              onOpenRoute={(routeId) =>
                setDialog({ kind: "edit", serverId: server.id, routeId })
              }
              onAddRoute={() =>
                setDialog({
                  kind: "create",
                  serverId: server.id,
                  route: { path: "/" },
                })
              }
            />
          ))}
        </ul>
      )}

      <MockRouteDialog target={dialog} onClose={() => setDialog(null)} />
    </div>
  );
}

function ErrorNotice({ message }: { message: string }) {
  return (
    <div
      role="alert"
      className="relative m-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1.5 pr-6 text-xs"
    >
      {message}
      <button
        onClick={() => useAppStore.setState({ mockError: null })}
        aria-label="Dismiss"
        className="absolute top-1 right-1 text-zinc-500"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}

function ServerItem({
  server,
  open,
  onToggle,
  editing,
  setEditing,
  onOpenRoute,
  onAddRoute,
}: {
  server: MockServer;
  open: boolean;
  onToggle: () => void;
  editing: "name" | "slug" | null;
  setEditing: (e: Editing) => void;
  onOpenRoute: (routeId: string) => void;
  onAddRoute: () => void;
}) {
  const servers = useAppStore((s) => s.mockServers);
  const updateMockServer = useAppStore((s) => s.updateMockServer);
  const deleteMockServer = useAppStore((s) => s.deleteMockServer);
  const updateMockRoute = useAppStore((s) => s.updateMockRoute);
  const deleteMockRoute = useAppStore((s) => s.deleteMockRoute);
  const duplicateMockRoute = useAppStore((s) => s.duplicateMockRoute);
  const [copied, setCopied] = useState(false);

  const url = mockServerUrl(window.location.origin, server.slug);
  const copyUrl = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const commit = (field: "name" | "slug", value: string) => {
    setEditing(null);
    const v = value.trim();
    if (!v) return;
    if (field === "name") {
      updateMockServer(server.id, { name: v });
    } else {
      const slug = slugify(v);
      if (slug === server.slug) return;
      const taken = servers
        .filter((s) => s.id !== server.id)
        .map((s) => s.slug);
      updateMockServer(server.id, { slug: uniqueSlug(slug, taken) });
    }
  };

  return (
    <li>
      <div className="group flex items-center gap-1 px-2 py-1 hover:bg-zinc-100 dark:hover:bg-zinc-900">
        <button
          onClick={onToggle}
          aria-label={
            open ? `Collapse ${server.name}` : `Expand ${server.name}`
          }
          aria-expanded={open}
          className="text-zinc-500"
        >
          {open ? (
            <ChevronDown className="h-4 w-4" />
          ) : (
            <ChevronRight className="h-4 w-4" />
          )}
        </button>
        <Server className="h-4 w-4 shrink-0 text-orange-500" />
        {editing === "name" ? (
          <InlineInput
            initial={server.name}
            label="Mock server name"
            onDone={(v) => commit("name", v)}
            onCancel={() => setEditing(null)}
          />
        ) : (
          <span
            className="min-w-0 flex-1 truncate text-sm font-medium"
            onDoubleClick={() => setEditing({ id: server.id, field: "name" })}
          >
            {server.name}
          </span>
        )}
        <button
          onClick={onAddRoute}
          aria-label={`Add route to ${server.name}`}
          title="Add route"
          className="rounded p-0.5 text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-zinc-200 focus:opacity-100 dark:hover:bg-zinc-700"
        >
          <Plus className="h-4 w-4" />
        </button>
        <Menu
          label={`Actions for ${server.name}`}
          className="opacity-0 group-hover:opacity-100 focus-within:opacity-100"
          items={[
            {
              label: "Add route",
              icon: <Plus className="h-3.5 w-3.5" />,
              onSelect: onAddRoute,
            },
            {
              label: "Rename",
              icon: <Pencil className="h-3.5 w-3.5" />,
              onSelect: () => setEditing({ id: server.id, field: "name" }),
            },
            {
              label: "Change URL name",
              icon: <Link className="h-3.5 w-3.5" />,
              onSelect: () => setEditing({ id: server.id, field: "slug" }),
            },
            {
              label: "Delete",
              icon: <Trash2 className="h-3.5 w-3.5" />,
              danger: true,
              onSelect: () => {
                if (
                  confirm(
                    `Delete the mock server "${server.name}" and its ${server.routes.length} route(s)?`,
                  )
                )
                  deleteMockServer(server.id);
              },
            },
          ]}
        />
      </div>

      {open && (
        <>
          <div className="flex items-center gap-1 pr-2 pl-8 text-[11px] text-zinc-500">
            {editing === "slug" ? (
              <InlineInput
                initial={server.slug}
                label="Mock server URL name"
                onDone={(v) => commit("slug", v)}
                onCancel={() => setEditing(null)}
              />
            ) : (
              <>
                <code className="min-w-0 flex-1 truncate" title={url}>
                  /api/mock/{server.slug}
                </code>
                <button
                  onClick={copyUrl}
                  aria-label={`Copy URL of ${server.name}`}
                  title="Copy URL"
                  className="rounded p-0.5 hover:bg-zinc-200 dark:hover:bg-zinc-700"
                >
                  {copied ? (
                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" />
                  )}
                </button>
              </>
            )}
          </div>
          {server.routes.length === 0 ? (
            <p className="py-1 pl-8 text-xs text-zinc-500">No routes yet.</p>
          ) : (
            <ul aria-label={`Routes of ${server.name}`}>
              {server.routes.map((r) => {
                const label = `${r.method} ${r.path}`;
                return (
                  <li
                    key={r.id}
                    className="group flex items-center gap-1.5 py-1 pr-2 pl-7 hover:bg-zinc-100 dark:hover:bg-zinc-900"
                  >
                    <input
                      type="checkbox"
                      checked={r.enabled}
                      onChange={(e) =>
                        updateMockRoute(server.id, r.id, {
                          enabled: e.target.checked,
                        })
                      }
                      aria-label={`Enable ${label}`}
                      className="accent-orange-500"
                    />
                    <button
                      onClick={() => onOpenRoute(r.id)}
                      className={cn(
                        "flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs",
                        !r.enabled && "opacity-50",
                      )}
                      title={r.name || label}
                    >
                      <span
                        className={cn(
                          "w-12 shrink-0 font-mono text-[10px] font-bold",
                          r.method === "ANY"
                            ? "text-zinc-500"
                            : METHOD_COLORS[r.method as HttpMethod],
                        )}
                      >
                        {r.method}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono">
                        {r.name || r.path}
                      </span>
                      <span className="text-zinc-500">{r.status}</span>
                    </button>
                    <Menu
                      label={`Actions for ${label}`}
                      className="opacity-0 group-hover:opacity-100 focus-within:opacity-100"
                      items={[
                        {
                          label: "Edit",
                          icon: <Pencil className="h-3.5 w-3.5" />,
                          onSelect: () => onOpenRoute(r.id),
                        },
                        {
                          label: "Duplicate",
                          icon: <Copy className="h-3.5 w-3.5" />,
                          onSelect: () => duplicateMockRoute(server.id, r.id),
                        },
                        {
                          label: "Delete",
                          icon: <Trash2 className="h-3.5 w-3.5" />,
                          danger: true,
                          onSelect: () => deleteMockRoute(server.id, r.id),
                        },
                      ]}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

function InlineInput({
  initial,
  label,
  onDone,
  onCancel,
}: {
  initial: string;
  label: string;
  onDone: (value: string) => void;
  onCancel: () => void;
}) {
  const [value, setValue] = useState(initial);
  // Enter/Escape unmount the input, which also blurs it: act only once.
  const done = useRef(false);
  const finish = (save: boolean) => {
    if (done.current) return;
    done.current = true;
    if (save) onDone(value);
    else onCancel();
  };
  return (
    <input
      autoFocus
      value={value}
      aria-label={label}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={() => finish(true)}
      onKeyDown={(e) => {
        if (e.key === "Enter") finish(true);
        if (e.key === "Escape") finish(false);
      }}
      className="min-w-0 flex-1 rounded border border-orange-500 bg-transparent px-1 py-0.5 font-sans text-sm text-zinc-900 outline-none dark:text-zinc-100"
    />
  );
}
