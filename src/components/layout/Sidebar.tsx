"use client";

import { useState } from "react";
import { FolderTree, History, Server } from "lucide-react";
import { cn } from "@/lib/utils";
import CollectionsPanel from "@/components/sidebar/CollectionsPanel";
import HistoryPanel from "@/components/sidebar/HistoryPanel";
import MocksPanel from "@/components/sidebar/MocksPanel";

type Tab = "collections" | "history" | "mocks";

export default function Sidebar() {
  const [tab, setTab] = useState<Tab>("collections");

  return (
    <aside className="flex w-72 shrink-0 flex-col border-r border-line bg-panel">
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
