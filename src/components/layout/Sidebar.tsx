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
    <aside className="flex w-72 shrink-0 flex-col border-r border-zinc-200 dark:border-zinc-800">
      <div
        role="tablist"
        aria-label="Sidebar"
        className="flex border-b border-zinc-200 text-sm dark:border-zinc-800"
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
              "flex flex-1 items-center justify-center gap-1.5 py-2.5",
              tab === id
                ? "border-b-2 border-orange-500 font-medium"
                : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
            )}
          >
            <Icon className="h-4 w-4" />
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
