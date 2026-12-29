"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { keysFor, type Action } from "@/lib/shortcuts";
import { fuzzyScore } from "@/lib/search";
import type { CollectionNode } from "@/lib/types";
import { cn, methodBadge } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

interface Entry {
  id: string;
  label: string;
  /** Where a request is, or what kind of command this is. */
  detail: string;
  /** More text the search looks at. */
  search?: string;
  shortcut?: Action;
  badge?: { label: string; color: string };
  run: () => void;
}

/** More than this and typing is quicker than scrolling. */
const SHOWN = 50;

function requestEntries(
  nodes: CollectionNode[],
  path: string[],
  open: (id: string) => void,
): Entry[] {
  return nodes.flatMap((node) =>
    node.type === "folder"
      ? requestEntries(node.children, [...path, node.name], open)
      : [
          {
            id: node.id,
            label: node.request.name,
            detail: path.join(" / "),
            search: node.request.url,
            badge: methodBadge(node.request),
            run: () => open(node.id),
          },
        ],
  );
}

/** Find a saved request or run a command (#97). */
export default function CommandPalette({
  onClose,
  onImport,
  onShortcuts,
  onToggleSidebar,
}: {
  onClose: () => void;
  onImport: () => void;
  onShortcuts: () => void;
  onToggleSidebar: () => void;
}) {
  const overrides = useAppStore((s) => s.shortcutOverrides);
  const collections = useAppStore((s) => s.collections);
  const environments = useAppStore((s) => s.environments);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState(0);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  useEffect(() => {
    const d = dialogRef.current;
    if (d && !d.open) d.showModal();
  }, []);

  const entries = useMemo(() => {
    const s = useAppStore.getState();
    const command = (
      id: string,
      label: string,
      run: () => void,
      shortcut?: Action,
    ): Entry => ({ id, label, shortcut, detail: "Command", run });
    /** Commands that close the palette before acting. */
    const then = (action: () => void) => () => {
      onClose();
      action();
    };
    return [
      ...requestEntries(collections, [], (id) =>
        then(() => s.openRequest(id))(),
      ),
      command("new", "New request", then(s.newDraft), "new"),
      command(
        "close",
        "Close tab",
        then(() => s.closeTab(s.activeTabId)),
        "close",
      ),
      command("import", "Import…", onImport),
      command(
        "sidebar",
        "Show or hide the sidebar",
        then(onToggleSidebar),
        "sidebar",
      ),
      command(
        "cookies",
        "Manage cookies",
        then(() => s.openCookieManager(true)),
      ),
      command("shortcuts", "Keyboard shortcuts", onShortcuts, "shortcuts"),
      ...collections.map((c) =>
        command(
          `run-${c.id}`,
          `Run collection: ${c.name}`,
          then(() => s.openRunner(c.id)),
        ),
      ),
      ...[{ id: null, name: "No environment" }, ...environments].map((env) =>
        command(
          `env-${env.id}`,
          `Switch environment: ${env.name || "Untitled"}`,
          then(() => s.setActiveEnvironment(env.id)),
        ),
      ),
      ...(
        [
          ["light", "Light"],
          ["dark", "Dark"],
          ["system", "Auto (follow system)"],
        ] as const
      ).map(([theme, label]) =>
        command(
          `theme-${theme}`,
          `Theme: ${label}`,
          then(() => s.setTheme(theme)),
        ),
      ),
    ];
  }, [
    collections,
    environments,
    onClose,
    onImport,
    onShortcuts,
    onToggleSidebar,
  ]);

  const results = useMemo(() => {
    if (!query.trim()) return entries.slice(0, SHOWN);
    return entries
      .flatMap((entry) => {
        const score = fuzzyScore(
          `${entry.label} ${entry.detail} ${entry.search ?? ""}`,
          query,
        );
        return score === null ? [] : [{ entry, score }];
      })
      .sort((a, b) => b.score - a.score)
      .slice(0, SHOWN)
      .map((r) => r.entry);
  }, [entries, query]);

  const move = (to: number) => {
    const next = (to + results.length) % results.length;
    setSelected(next);
    listRef.current?.children[next]?.scrollIntoView({ block: "nearest" });
  };

  return (
    <dialog
      ref={dialogRef}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // A click on the backdrop closes; inside the box it doesn't reach here.
      onClick={(e) => e.target === e.currentTarget && onClose()}
      aria-label="Command palette"
      className="mx-auto mt-[12vh] w-[min(36rem,92vw)] rounded-lg border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/50"
    >
      <input
        autoFocus
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setSelected(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") move(selected + 1);
          else if (e.key === "ArrowUp") move(selected - 1);
          else if (e.key === "Enter") results[selected]?.run();
          else return;
          e.preventDefault();
        }}
        role="combobox"
        aria-expanded="true"
        aria-controls="palette-results"
        aria-activedescendant={
          results[selected] ? `palette-${results[selected].id}` : undefined
        }
        aria-label="Search requests and commands"
        placeholder="Search requests and commands"
        className="w-full border-b border-line bg-transparent px-3 py-2.5 text-sm outline-none"
      />
      <ul
        ref={listRef}
        id="palette-results"
        role="listbox"
        aria-label="Results"
        className="max-h-[50vh] overflow-auto p-1 text-sm"
      >
        {results.map((entry, i) => (
          <li
            key={entry.id}
            id={`palette-${entry.id}`}
            role="option"
            aria-selected={i === selected}
            onMouseMove={() => setSelected(i)}
            onClick={entry.run}
            className={cn(
              "flex cursor-pointer items-center gap-2 rounded px-2 py-1.5",
              i === selected && "bg-hover",
            )}
          >
            {entry.badge && (
              <span
                className={cn(
                  "w-12 shrink-0 font-mono text-[10px] font-semibold",
                  entry.badge.color,
                )}
              >
                {entry.badge.label}
              </span>
            )}
            <span className="min-w-0 flex-1 truncate">{entry.label}</span>
            <span className="max-w-[45%] shrink-0 truncate text-xs text-muted">
              {(entry.shortcut &&
                keysFor(entry.shortcut, overrides).join(" · ")) ||
                entry.detail}
            </span>
          </li>
        ))}
      </ul>
      {results.length === 0 && (
        <p className="px-3 pb-3 text-sm text-muted">Nothing matches.</p>
      )}
    </dialog>
  );
}
