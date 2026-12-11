"use client";

import EmptyState from "@/components/ui/EmptyState";
import { useRef, useState } from "react";
import {
  FolderTree,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Folder,
  FolderOpen,
  FolderPlus,
  Pencil,
  Plus,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { downloadJson, safeFilename } from "@/lib/download";
import { fromPostman, toPostman } from "@/lib/postman";
import type { CollectionFolder, CollectionNode } from "@/lib/types";
import { cn, METHOD_COLORS } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import Menu, { type MenuItem } from "@/components/ui/Menu";

const DRAG_TYPE = "application/x-echoyard-node";

type DropTarget = { id: string; mode: "into" | "before" } | null;

export default function CollectionsPanel() {
  const collections = useAppStore((s) => s.collections);
  const addCollection = useAppStore((s) => s.addCollection);
  const importCollection = useAppStore((s) => s.importCollection);
  const importEnvironment = useAppStore((s) => s.importEnvironment);
  const [renaming, setRenaming] = useState<string | null>(null);
  // Folders start open; this tracks the ones the user collapsed.
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [notice, setNotice] = useState<{
    kind: "ok" | "error";
    lines: string[];
  } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const toggle = (id: string, open?: boolean) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (open ?? next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const onImport = async (file: File) => {
    try {
      const { collection, variables, warnings } = fromPostman(
        JSON.parse(await file.text()),
      );
      importCollection(collection);
      toggle(collection.id, true);
      const lines = [`Imported "${collection.name}".`];
      if (variables.length) {
        // Echoyard has no collection variables, so they become an environment.
        const env = importEnvironment(collection.name, variables);
        lines.push(
          `Its ${variables.length} variable(s) were added as the environment "${env.name}"${env.activated ? ", now active" : ". Select it to use them"}.`,
        );
      }
      setNotice({ kind: "ok", lines: [...lines, ...warnings] });
    } catch (err) {
      const msg =
        err instanceof SyntaxError
          ? "The file isn't valid JSON."
          : (err as Error).message;
      setNotice({
        kind: "error",
        lines: [`Couldn't import ${file.name}. ${msg}`],
      });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-2 py-1.5">
        <button
          onClick={() => {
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
          onClick={() => fileRef.current?.click()}
          className="ml-auto flex items-center gap-1 rounded px-2 py-1 text-xs hover:bg-hover"
          title="Import a Postman v2.1 collection"
        >
          <Upload className="h-3.5 w-3.5" />
          Import
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".json,application/json"
          aria-label="Import Postman collection"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void onImport(file);
            e.target.value = "";
          }}
        />
      </div>

      {notice && (
        <div
          role="status"
          className={cn(
            "relative m-2 rounded-md border px-2 py-1.5 pr-6 text-xs",
            notice.kind === "ok"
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
            className="absolute top-1 right-1 text-muted"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {collections.length === 0 ? (
        <EmptyState icon={FolderTree} title="No collections yet">
          Save a request to start one, or import a Postman collection.
        </EmptyState>
      ) : (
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
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function TreeNode({
  node,
  depth,
  isRoot = false,
  collapsed,
  toggle,
  renaming,
  setRenaming,
}: {
  node: CollectionNode;
  depth: number;
  isRoot?: boolean;
  collapsed: Set<string>;
  toggle: (id: string, open?: boolean) => void;
  renaming: string | null;
  setRenaming: (id: string | null) => void;
}) {
  const activeId = useAppStore((s) => s.draft.savedId);
  const openRequest = useAppStore((s) => s.openRequest);
  const addFolder = useAppStore((s) => s.addFolder);
  const renameItem = useAppStore((s) => s.renameItem);
  const deleteItem = useAppStore((s) => s.deleteItem);
  const duplicateItem = useAppStore((s) => s.duplicateItem);
  const moveItem = useAppStore((s) => s.moveItem);
  const collections = useAppStore((s) => s.collections);
  const [drop, setDrop] = useState<DropTarget>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isFolder = node.type === "folder";
  const name = isFolder ? node.name : node.request.name;
  const open = isFolder && !collapsed.has(node.id);

  const menu: MenuItem[] = [
    ...(isFolder
      ? [
          {
            label: "Add folder",
            icon: <FolderPlus className="h-3.5 w-3.5" />,
            onSelect: () => {
              const id = addFolder(node.id, "New folder");
              toggle(node.id, true);
              setRenaming(id);
            },
          },
        ]
      : []),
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
          else openRequest(node.id);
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
              METHOD_COLORS[node.request.method],
            )}
          >
            {node.request.method === "DELETE" ? "DEL" : node.request.method}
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
          <span
            className="flex shrink-0 items-center gap-1 text-xs"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              onClick={() => deleteItem(node.id)}
              className="rounded bg-rose-600 px-1.5 py-0.5 text-white"
            >
              Delete
            </button>
            <button
              onClick={() => setConfirmDelete(false)}
              className="px-1 text-muted"
            >
              Cancel
            </button>
          </span>
        ) : (
          <Menu
            items={menu}
            label={`Actions for ${name}`}
            className="opacity-0 group-hover:opacity-100 focus-within:opacity-100"
          />
        )}
      </div>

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
