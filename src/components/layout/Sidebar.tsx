"use client";

import { FolderTree, History, Server } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import CollectionsPanel from "@/components/sidebar/CollectionsPanel";
import HistoryPanel from "@/components/sidebar/HistoryPanel";
import MocksPanel from "@/components/sidebar/MocksPanel";

export default function Sidebar() {
  const tab = useAppStore((s) => s.sidebarTab);
  const setTab = useAppStore((s) => s.setSidebarTab);

  return (
    <aside id="sidebar" className="flex min-w-0 flex-1 flex-col bg-panel">
      <div
        role="tablist"
        aria-label="Sidebar"
        className="m-2 flex rounded-lg bg-hover p-0.5 text-xs"
      >
        {(
          [
            ["collections", "Collections", FolderTree],
            ["history", "History", History],
            ["mocks", "Mocks", Server],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            className={cn(
              "flex flex-1 items-center justify-center gap-1 rounded-md py-1.5",
              tab === id
                ? "bg-thumb font-medium text-fg shadow-sm"
                : "text-muted hover:text-fg",
            )}
          >
            <Icon className="h-3.5 w-3.5" />
            {label}
          </button>
        ))}
      </div>

      {tab === "collections" && <CollectionsPanel />}
      {tab === "history" && <HistoryPanel />}
      {tab === "mocks" && <MocksPanel />}
    </aside>
  );
}
