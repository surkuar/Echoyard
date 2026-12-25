"use client";
import { withEffectiveAuth } from "@/lib/auth";

import EmptyState from "@/components/ui/EmptyState";
import FilterInput from "@/components/ui/FilterInput";
import { visibleNodeIds } from "@/lib/search";
import { useState } from "react";
import {
  BookText,
  Braces,
  FolderTree,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FilePlus,
  Terminal,
  Folder,
  FolderOpen,
  FolderPlus,
  KeyRound,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Trash2,
  Upload,
  Server,
} from "lucide-react";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import { toCurl } from "@/lib/codegen";
import { stringify as toYaml } from "yaml";
import {
  downloadJson,
  downloadText,
  safeFilename,
  downloadBlob,
} from "@/lib/download";
import { docsToHtml } from "@/lib/docsExport";
import { toOpenApi } from "@/lib/formats/openapi";
import { toPostman } from "@/lib/formats/postman";
import type { CollectionFolder, CollectionNode, KeyValue } from "@/lib/types";
import { cn, methodBadge } from "@/lib/utils";
import { layeredVariableMap, variableLayers } from "@/lib/variables";
import {
  type AppState,
  selectActiveEnvironment,
  useAppStore,
} from "@/store/useAppStore";
import ImportDialog from "@/components/import/ImportDialog";
import InlineDeleteConfirm from "@/components/ui/InlineDeleteConfirm";
import Menu, { type MenuItem } from "@/components/ui/Menu";

const DRAG_TYPE = "application/x-echoyard-node";

type DropTarget = { id: string; mode: "into" | "before" } | null;

export default function CollectionsPanel() {
  const collections = useAppStore((s) => s.collections);
  const addCollection = useAppStore((s) => s.addCollection);
  const [renaming, setRenaming] = useState<string | null>(null);
  // Folders start open; this tracks the ones the user collapsed.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [importing, setImporting] = useState(false);
  const [query, setQuery] = useState("");
  const visible = visibleNodeIds(collections, query);

  const toggle = (id: string, open?: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (open ?? next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
        <button
          onClick={() => {
            setQuery(""); // or the new, empty collection stays hidden
            const id = addCollection("New collection");
            setRenaming(id);
            toggle(id, true);
          }}
          className="flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-hover"
        >
          <Plus className="h-3.5 w-3.5" />
          New collection
        </button>
        <button
          onClick={() => setImporting(true)}
          className="ml-auto flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-hover"
          title="Import Postman collections and environments, Echoyard backups or cURL commands"
        >
          <Upload className="h-3.5 w-3.5" />
          Import
        </button>
      </div>
      {importing && <ImportDialog onClose={() => setImporting(false)} />}

      {collections.length === 0 ? (
        <EmptyState icon={FolderTree} title="No collections yet">
          Save a request to start one, or import a Postman collection.
        </EmptyState>
      ) : (
        <>
          <FilterInput
            label="Filter collections"
            value={query}
            onChange={setQuery}
          />
          {visible?.size === 0 && (
            <p className="px-3 py-2 text-xs text-muted">
              No matching requests.
            </p>
          )}
          <ul
            role="tree"
            aria-label="Collections"
            className="min-h-0 flex-1 overflow-auto py-1 text-sm"
          >
            {collections.map((c) => (
              <TreeNode
                key={c.id}
                node={c}
                depth={0}
                isRoot
                collapsed={collapsed}
                toggle={toggle}
                renaming={renaming}
                setRenaming={setRenaming}
                visible={visible}
                clearFilter={() => setQuery("")}
              />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}

/** What `nodeId` sees, with secret values left as {{name}}. */
const exportVariables = (
  state: AppState,
  nodeId: string,
  requestVariables?: KeyValue[],
) =>
  layeredVariableMap(
    variableLayers({
      globals: state.globals,
      collections: state.collections,
      environment: selectActiveEnvironment(state),
      nodeId,
      requestVariables,
    }),
    "omit",
  );

function TreeNode({
  node,
  depth,
  isRoot = false,
  collapsed,
  toggle,
  renaming,
  setRenaming,
  visible,
  clearFilter,
}: {
  node: CollectionNode;
  depth: number;
  isRoot?: boolean;
  collapsed: Set<string>;
  toggle: (id: string, open?: boolean) => void;
  renaming: string | null;
  setRenaming: (id: string | null) => void;
  /** Ids the filter lets through; null when not filtering. */
  visible: Set<string> | null;
  clearFilter: () => void;
}) {
  const activeId = useAppStore((s) => s.draft.savedId);
  const openRequest = useAppStore((s) => s.openRequest);
  const addFolder = useAppStore((s) => s.addFolder);
  const addRequest = useAppStore((s) => s.addRequest);
  const renameItem = useAppStore((s) => s.renameItem);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const duplicateItem = useAppStore((s) => s.duplicateItem);
  const moveItem = useAppStore((s) => s.moveItem);
  const collections = useAppStore((s) => s.collections);
  const [drop, setDrop] = useState<DropTarget>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [confirmExampleDelete, setConfirmExampleDelete] = useState<
    string | null
  >(null);

  const isFolder = node.type === "folder";
  const name = isFolder ? node.name : node.request.name;
  // While filtering, folders open to show their matches.
  const open = isFolder && (visible !== null || !collapsed.has(node.id));

  const onAddRequest = () => {
    clearFilter(); // or the new request is hidden
    const id = addRequest(node.id);
    toggle(node.id, true);
    setRenaming(id);
  };

  const menu: MenuItem[] = [
    ...(isFolder
      ? [
          {
            label: "Add request",
            icon: <FilePlus className="h-3.5 w-3.5" />,
            onSelect: onAddRequest,
          },
          {
            label: "Add folder",
            icon: <FolderPlus className="h-3.5 w-3.5" />,
            onSelect: () => {
              clearFilter();
              const id = addFolder(node.id, "New folder");
              toggle(node.id, true);
              setRenaming(id);
            },
          },
          {
            label: "Auth…",
            title: `Set the auth that requests in this ${isRoot ? "collection" : "folder"} use when their auth is Inherit`,
            icon: <KeyRound className="h-3.5 w-3.5" />,
            onSelect: () => useAppStore.getState().editFolderAuth(node.id),
          },
          {
            label: "Variables…",
            title: `Set variables for requests in this ${isRoot ? "collection" : "folder"}`,
            icon: <Braces className="h-3.5 w-3.5" />,
            onSelect: () => useAppStore.getState().editFolderVariables(node.id),
          },
          {
            label: "Docs…",
            title: `Write documentation for this ${isRoot ? "collection" : "folder"}`,
            icon: <BookText className="h-3.5 w-3.5" />,
            onSelect: () => useAppStore.getState().editFolderDocs(node.id),
          },
          {
            label: "Create mock server",
            title: "Make a route for each saved example in here",
            icon: <Server className="h-3.5 w-3.5" />,
            onSelect: () => {
              const made = useAppStore
                .getState()
                .createMockFromExamples(node.id);
              if (!made)
                window.alert(
                  "There are no saved examples here. Send a request and use Save as example first.",
                );
            },
          },
          {
            label: "Run…",
            title: `Send every request in this ${isRoot ? "collection" : "folder"} in order, and check their assertions`,
            icon: <Play className="h-3.5 w-3.5" />,
            onSelect: () => useAppStore.getState().openRunner(node.id),
          },
        ]
      : []),
    ...(isFolder || node.request.kind
      ? []
      : [
          {
            label: "Copy as cURL",
            title:
              "Copy a curl command for this request, with its variables filled in (secret ones left as {{name}})",
            icon: <Terminal className="h-3.5 w-3.5" />,
            onSelect: () => {
              const state = useAppStore.getState();
              const request = withEffectiveAuth(
                { ...node.request, savedId: node.id },
                state.collections,
              );
              void navigator.clipboard.writeText(
                toCurl(
                  buildProxyRequest(
                    request,
                    exportVariables(state, node.id, request.variables),
                  ),
                ),
              );
            },
          },
        ]),
    {
      label: "Rename",
      icon: <Pencil className="h-3.5 w-3.5" />,
      onSelect: () => setRenaming(node.id),
    },
    {
      label: "Duplicate",
      icon: <Copy className="h-3.5 w-3.5" />,
      onSelect: () => duplicateItem(node.id),
    },
    ...(isRoot
      ? [
          {
            label: "Sync with spec…",
            title:
              "Compare this collection with its OpenAPI spec and bring in what changed, keeping your own edits",
            icon: <RefreshCw className="h-3.5 w-3.5" />,
            onSelect: () => useAppStore.getState().syncWithSpec(node.id),
          },
          {
            label: "Export collection",
            title:
              "Download as a JSON file you can import into Echoyard or other API tools",
            icon: <Download className="h-3.5 w-3.5" />,
            onSelect: () =>
              downloadJson(
                `${safeFilename(name)}.postman_collection.json`,
                toPostman(node as CollectionFolder),
              ),
          },
          {
            label: "Export docs (HTML)",
            title:
              "Download these docs, with each request's method and URL, as one web page",
            icon: <Download className="h-3.5 w-3.5" />,
            onSelect: () =>
              downloadBlob(
                `${safeFilename(name)}.docs.html`,
                new Blob([docsToHtml(node as CollectionFolder)], {
                  type: "text/html",
                }),
              ),
          },
          ...(["yaml", "json"] as const).map((format) => ({
            label: `Export as OpenAPI 3.0 (${format.toUpperCase()})`,
            title:
              "Download a basic OpenAPI 3.0 description of these requests: paths, parameters, example bodies and auth",
            icon: <Download className="h-3.5 w-3.5" />,
            onSelect: () => {
              const { doc } = toOpenApi(
                node as CollectionFolder,
                exportVariables(useAppStore.getState(), node.id),
              );
              const file = `${safeFilename(name)}.openapi.${format}`;
              if (format === "json") downloadJson(file, doc);
              else downloadText(file, toYaml(doc), "application/yaml");
            },
          })),
        ]
      : []),
    {
      label: "Delete",
      icon: <Trash2 className="h-3.5 w-3.5" />,
      danger: true,
      onSelect: () => setConfirmDelete(true),
    },
  ];

  /** Where a drop on this row would land: inside a folder, or before this row. */
  const dropMode = (e: React.DragEvent): "into" | "before" => {
    if (!isFolder) return "before";
    if (isRoot) {
      // Dropping a collection on a collection reorders; anything else goes inside.
      return e.dataTransfer.types.includes(`${DRAG_TYPE}-root`)
        ? "before"
        : "into";
    }
    const rect = e.currentTarget.getBoundingClientRect();
    return e.clientY - rect.top < rect.height * 0.3 ? "before" : "into";
  };

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const id = e.dataTransfer.getData(DRAG_TYPE);
    const mode = dropMode(e);
    setDrop(null);
    if (!id || id === node.id) return;
    if (mode === "into") {
      moveItem(id, node.id);
      toggle(node.id, true);
      return;
    }
    // Insert before this node in its parent (or at the root).
    if (isRoot) {
      moveItem(
        id,
        null,
        collections.findIndex((c) => c.id === node.id),
      );
      return;
    }
    const parent = findParent(collections, node.id);
    if (parent)
      moveItem(
        id,
        parent.id,
        parent.children.findIndex((c) => c.id === node.id),
      );
  };

  if (visible && !visible.has(node.id)) return null;

  return (
    <li
      role="treeitem"
      aria-selected={node.id === activeId}
      aria-expanded={isFolder ? open : undefined}
      aria-label={name}
    >
      <div
        draggable={renaming !== node.id}
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG_TYPE, node.id);
          if (isRoot) e.dataTransfer.setData(`${DRAG_TYPE}-root`, "1");
          e.dataTransfer.effectAllowed = "move";
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG_TYPE)) return;
          // Only collections can be dropped between collections.
          const draggingRoot = e.dataTransfer.types.includes(
            `${DRAG_TYPE}-root`,
          );
          if (draggingRoot && !isRoot) return;
          e.preventDefault();
          e.stopPropagation();
          setDrop({ id: node.id, mode: dropMode(e) });
        }}
        onDragLeave={() => setDrop(null)}
        onDrop={onDrop}
        onClick={() => {
          if (renaming === node.id) return;
          if (isFolder) toggle(node.id);
          else {
            openRequest(node.id);
            useAppStore.getState().setSidebarDrawerOpen(false);
          }
        }}
        style={{ paddingLeft: `${depth * 14 + 6}px` }}
        className={cn(
          "group flex cursor-pointer items-center gap-1.5 py-1 pr-2",
          node.id === activeId ? "bg-brand-500/10" : "hover:bg-hover",
          drop?.mode === "into" &&
            "bg-brand-500/15 ring-1 ring-brand-500 ring-inset",
          drop?.mode === "before" &&
            "shadow-[inset_0_2px_0_0_var(--color-brand-500)]",
        )}
      >
        {isFolder ? (
          <>
            {open ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-subtle" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-subtle" />
            )}
            {open ? (
              <FolderOpen className="h-4 w-4 shrink-0 text-muted" />
            ) : (
              <Folder className="h-4 w-4 shrink-0 text-muted" />
            )}
          </>
        ) : (
          <span
            className={cn(
              "w-12 shrink-0 text-right font-mono text-[10px] font-bold",
              methodBadge(node.request).color,
            )}
          >
            {methodBadge(node.request).label}
          </span>
        )}

        {renaming === node.id ? (
          <RenameInput
            initial={name}
            onDone={(value) => {
              if (value !== null && value.trim())
                renameItem(node.id, value.trim());
              setRenaming(null);
            }}
          />
        ) : (
          <span
            className={cn("min-w-0 flex-1 truncate", isRoot && "font-medium")}
          >
            {name}
          </span>
        )}

        {confirmDelete ? (
          <InlineDeleteConfirm
            label={name}
            onConfirm={() => deleteItem(node.id)}
            onCancel={() => setConfirmDelete(false)}
          />
        ) : (
          <>
            {isFolder && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onAddRequest();
                }}
                aria-label={`Add request to ${name}`}
                title="Add request"
                className="shrink-0 rounded p-0.5 text-zinc-500 opacity-0 group-hover:opacity-100 hover:bg-zinc-200 hover:text-zinc-800 focus:opacity-100 dark:hover:bg-zinc-700 dark:hover:text-zinc-100"
              >
                <Plus className="h-4 w-4" />
              </button>
            )}
            <Menu
              items={menu}
              label={`Actions for ${name}`}
              className="opacity-0 group-hover:opacity-100 focus-within:opacity-100"
            />
          </>
        )}
      </div>

      {!isFolder && !!node.request.examples?.length && (
        <ul aria-label={`Examples of ${name}`}>
          {node.request.examples.map((example) => (
            <li
              key={example.id}
              style={{ paddingLeft: `${(depth + 1) * 14 + 26}px` }}
              className="group/example flex items-center gap-1.5 pr-2 text-xs hover:bg-hover"
            >
              <button
                onClick={() => {
                  useAppStore.getState().openExample(node.id, example.id);
                  useAppStore.getState().setSidebarDrawerOpen(false);
                }}
                className="flex min-w-0 flex-1 items-center gap-1.5 py-0.5 text-left text-muted hover:text-fg"
              >
                <span className="font-mono text-[10px] font-bold">
                  {example.status}
                </span>
                <span className="truncate">{example.name}</span>
              </button>
              {confirmExampleDelete === example.id ? (
                <InlineDeleteConfirm
                  label={`example ${example.name}`}
                  onConfirm={() => {
                    setConfirmExampleDelete(null);
                    useAppStore.getState().deleteExample(node.id, example.id);
                  }}
                  onCancel={() => setConfirmExampleDelete(null)}
                />
              ) : (
                <button
                  onClick={() => setConfirmExampleDelete(example.id)}
                  aria-label={`Delete example ${example.name}`}
                  title="Delete example"
                  className="shrink-0 rounded p-0.5 text-subtle opacity-0 group-hover/example:opacity-100 hover:text-rose-500 focus:opacity-100"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {isFolder && open && (
        <ul role="group">
          {node.children.length === 0 ? (
            <li
              style={{ paddingLeft: `${(depth + 1) * 14 + 26}px` }}
              className="py-1 text-xs text-subtle"
            >
              Empty
            </li>
          ) : (
            node.children.map((child) => (
              <TreeNode
                key={child.id}
                node={child}
                depth={depth + 1}
                collapsed={collapsed}
                toggle={toggle}
                renaming={renaming}
                setRenaming={setRenaming}
                visible={visible}
                clearFilter={clearFilter}
              />
            ))
          )}
        </ul>
      )}
    </li>
  );
}

function RenameInput({
  initial,
  onDone,
}: {
  initial: string;
  onDone: (value: string | null) => void;
}) {
  const [value, setValue] = useState(initial);
  return (
    <input
      autoFocus
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onFocus={(e) => e.target.select()}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter") onDone(value);
        if (e.key === "Escape") onDone(null);
      }}
      onBlur={() => onDone(value)}
      aria-label="Name"
      className="min-w-0 flex-1 rounded border border-brand-500 bg-transparent px-1 text-sm outline-none"
    />
  );
}

function findParent(
  nodes: CollectionNode[],
  id: string,
): CollectionFolder | undefined {
  for (const n of nodes) {
    if (n.type !== "folder") continue;
    if (n.children.some((c) => c.id === id)) return n;
    const found = findParent(n.children, id);
    if (found) return found;
  }
  return undefined;
}
