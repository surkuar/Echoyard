"use client";

import { useMemo, useRef } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { shortcutTitle } from "@/lib/shortcuts";
import { cn, methodBadge } from "@/lib/utils";
import { isTabDirty, selectTabs, useAppStore } from "@/store/useAppStore";

/** The strip of open requests above the request builder (#24). */
export default function RequestTabs() {
  const shortcuts = useAppStore((s) => s.shortcutOverrides);
  const stored = useAppStore((s) => s.tabs);
  const activeId = useAppStore((s) => s.activeTabId);
  const draft = useAppStore((s) => s.draft);
  const draftBaseline = useAppStore((s) => s.draftBaseline);
  const tabs = useMemo(
    () =>
      selectTabs({
        tabs: stored,
        activeTabId: activeId,
        draft,
        draftBaseline,
        result: null,
      }),
    [stored, activeId, draft, draftBaseline],
  );
  const collections = useAppStore((s) => s.collections);
  const sendingIds = useAppStore((s) => s.sendingIds);
  const activate = useAppStore((s) => s.activateTab);
  const closeTab = useAppStore((s) => s.closeTab);
  const moveTab = useAppStore((s) => s.moveTab);
  const newDraft = useAppStore((s) => s.newDraft);
  const dragged = useRef<string | null>(null);

  return (
    <div className="flex items-stretch border-b border-line bg-sunken">
      <div
        role="tablist"
        aria-label="Open requests"
        className="flex min-w-0 [scrollbar-width:thin] overflow-x-auto"
      >
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          const dirty = isTabDirty(tab, collections);
          const name = tab.draft.name || "Untitled request";
          return (
            <div
              key={tab.id}
              role="tab"
              aria-selected={active}
              aria-label={name}
              tabIndex={active ? 0 : -1}
              draggable
              title={tab.draft.url || name}
              onClick={() => activate(tab.id)}
              onKeyDown={(e) => {
                const step =
                  e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (step) {
                  const next = tabs[(index + step + tabs.length) % tabs.length];
                  activate(next.id);
                } else if (e.key === "Delete") closeTab(tab.id);
              }}
              onAuxClick={(e) => {
                // Middle-click closes, as in browsers.
                if (e.button === 1) {
                  e.preventDefault();
                  closeTab(tab.id);
                }
              }}
              onMouseDown={(e) => e.button === 1 && e.preventDefault()}
              onDragStart={() => (dragged.current = tab.id)}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                if (dragged.current && dragged.current !== tab.id)
                  moveTab(dragged.current, index);
                dragged.current = null;
              }}
              className={cn(
                "group flex max-w-56 min-w-28 shrink-0 cursor-pointer items-center gap-1.5 border-r border-line py-1.5 pr-1 pl-3 text-xs select-none",
                active
                  ? "bg-panel text-fg shadow-[inset_0_2px_0_var(--color-brand-500)]"
                  : "text-muted hover:bg-hover hover:text-fg",
              )}
            >
              <span
                className={cn(
                  "shrink-0 font-mono text-[10px] font-semibold",
                  methodBadge(tab.draft).color,
                )}
              >
                {methodBadge(tab.draft).label}
              </span>
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  !tab.draft.savedId && "italic",
                )}
              >
                {name}
              </span>
              {sendingIds.includes(tab.draft.id) && (
                <Loader2
                  className="h-3 w-3 shrink-0 animate-spin text-brand-500"
                  aria-label="Sending"
                />
              )}
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  closeTab(tab.id);
                }}
                aria-label={`Close ${name}`}
                title={shortcutTitle(
                  dirty ? "Unsaved changes. Close" : "Close",
                  "close",
                  shortcuts,
                )}
                className="relative grid h-5 w-5 shrink-0 place-items-center rounded hover:bg-thumb"
              >
                {dirty && (
                  <span
                    aria-label="Unsaved changes"
                    className="absolute h-2 w-2 rounded-full bg-amber-500 group-hover:hidden"
                  />
                )}
                <X
                  className={cn(
                    "h-3 w-3",
                    dirty && "invisible group-hover:visible",
                    !dirty && !active && "opacity-0 group-hover:opacity-100",
                  )}
                />
              </button>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        onClick={newDraft}
        aria-label="New tab"
        title={shortcutTitle("New request in a new tab", "new", shortcuts)}
        className="grid w-8 shrink-0 place-items-center text-muted hover:bg-hover hover:text-fg"
      >
        <Plus className="h-3.5 w-3.5" />
      </button>
    </div>
  );
}
