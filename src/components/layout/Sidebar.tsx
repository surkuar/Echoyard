"use client";

import { useEffect } from "react";
import { FolderTree, GitBranch, History, Server } from "lucide-react";
import { cn } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import { useGitStore } from "@/store/useGitStore";
import { useWorkspaceStore } from "@/store/workspaceSync";
import CollectionsPanel from "@/components/sidebar/CollectionsPanel";
import GitPanel from "@/components/sidebar/GitPanel";
import HistoryPanel from "@/components/sidebar/HistoryPanel";
import MocksPanel from "@/components/sidebar/MocksPanel";

export default function Sidebar() {
  const chosen = useAppStore((s) => s.sidebarTab);
  const setTab = useAppStore((s) => s.setSidebarTab);
  const workspaceDir = useWorkspaceStore((s) => s.dir);
  const refreshGit = useGitStore((s) => s.refresh);
  // Without a repository there is nothing to show; a broken one says why.
  const hasGit = useGitStore((s) => !!(s.info?.enabled || s.info?.error));
  const tab = chosen === "git" && !hasGit ? "collections" : chosen;

  // The folder can become a repository while the app is open.
  useEffect(() => {
    if (!workspaceDir) return;
    const look = () => void refreshGit();
    look();
    window.addEventListener("focus", look);
    return () => window.removeEventListener("focus", look);
  }, [workspaceDir, refreshGit]);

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
            ...(hasGit ? ([["git", "Git", GitBranch]] as const) : []),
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
            {/* Four names only fit without them. */}
            {!hasGit && <Icon className="h-3.5 w-3.5" />}
            {label}
          </button>
        ))}
      </div>

      {tab === "collections" && <CollectionsPanel />}
      {tab === "history" && <HistoryPanel />}
      {tab === "mocks" && <MocksPanel />}
      {tab === "git" && <GitPanel />}
    </aside>
  );
}
