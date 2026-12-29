"use client";

import { useState } from "react";
import {
  ArchiveRestore,
  Cookie,
  DatabaseBackup,
  FolderGit2,
  Globe,
  Columns2,
  Monitor,
  Network,
  Moon,
  PanelLeft,
  Server,
  Settings2,
  Sun,
  AudioWaveform,
} from "lucide-react";
import { downloadJson } from "@/lib/download";
import { backupFilename, createBackup } from "@/lib/formats/backup";
import { cn } from "@/lib/utils";
import type { Theme } from "@/store/useAppStore";
import { useAppStore } from "@/store/useAppStore";
import { useWorkspaceStore } from "@/store/workspaceSync";
import EnvironmentModal from "@/components/environments/EnvironmentModal";
import ImportDialog from "@/components/import/ImportDialog";
import NetworkSettingsDialog from "@/components/settings/NetworkSettingsDialog";
import Menu from "@/components/ui/Menu";
import { useMediaQuery } from "@/components/ui/useMediaQuery";
import { WIDE_QUERY } from "@/lib/layout";
import Shortcuts from "./Shortcuts";
import { shortcutTitle } from "@/lib/shortcuts";
import { useSidebar } from "./useSidebar";

function backUp(includeSecrets: boolean) {
  const s = useAppStore.getState();
  downloadJson(
    backupFilename(),
    createBackup(
      {
        globals: s.globals,
        collections: s.collections,
        environments: s.environments,
        history: s.history,
        mockServers: s.mockServers,
      },
      new Date(),
      { includeSecrets },
    ),
  );
}

export default function Header() {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const environments = useAppStore((s) => s.environments);
  const activeId = useAppStore((s) => s.activeEnvironmentId);
  const setActive = useAppStore((s) => s.setActiveEnvironment);
  const mockServers = useAppStore((s) => s.mockServers);
  const [managing, setManaging] = useState(false);
  const cookieCount = useAppStore((s) => s.cookieJar.length);
  const openCookies = useAppStore((s) => s.openCookieManager);
  const [restoring, setRestoring] = useState(false);
  const [networkOpen, setNetworkOpen] = useState(false);
  const sidebar = useSidebar();
  const shortcuts = useAppStore((s) => s.shortcutOverrides);
  const workspaceDir = useWorkspaceStore((s) => s.dir);
  const wide = useMediaQuery(WIDE_QUERY);
  const sideBySide = useAppStore((s) => s.sideBySide);
  const setSideBySide = useAppStore((s) => s.setSideBySide);
  const activeEnv = environments.find((e) => e.id === activeId);
  const mockServer = activeEnv?.mock?.serverId
    ? mockServers.find((m) => m.id === activeEnv.mock?.serverId)
    : undefined;

  return (
    <header className="flex min-h-12 shrink-0 flex-wrap items-center justify-between gap-x-2 border-b border-line bg-panel px-4 py-1">
      <div className="flex items-center gap-2.5">
        <button
          onClick={sidebar.toggle}
          aria-label="Toggle sidebar"
          aria-controls="sidebar"
          aria-expanded={sidebar.open}
          title={shortcutTitle(
            "Show or hide the sidebar",
            "sidebar",
            shortcuts,
          )}
          className="-ml-2 rounded-md p-2 text-fg-soft hover:bg-hover"
        >
          <PanelLeft className="h-4 w-4" />
        </button>
        <span className="grid h-7 w-7 place-items-center rounded-lg bg-gradient-to-br from-brand-500 to-brand-700 text-white shadow-sm">
          <AudioWaveform className="h-4 w-4" />
        </span>
        <span className="flex items-baseline gap-1.5 max-sm:sr-only">
          <span className="text-[15px] font-semibold tracking-tight">
            Echoyard
          </span>
          {process.env.NEXT_PUBLIC_APP_VERSION && (
            <span
              className="font-mono text-[11px] text-muted"
              title={`Echoyard version ${process.env.NEXT_PUBLIC_APP_VERSION}`}
            >
              v{process.env.NEXT_PUBLIC_APP_VERSION}
            </span>
          )}
        </span>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2">
        {workspaceDir && (
          <span
            className="flex items-center gap-1 rounded-full bg-hover px-2 py-0.5 text-xs font-medium text-fg-soft"
            title={`Collections and environments are files in ${workspaceDir}`}
          >
            <FolderGit2 className="h-3.5 w-3.5" />
            {workspaceDir.split(/[\\/]/).filter(Boolean).pop()}
          </span>
        )}
        {mockServer && (
          <button
            onClick={() => setManaging(true)}
            className="flex items-center gap-1 rounded-full bg-violet-500/15 px-2 py-0.5 text-xs font-medium text-violet-700 dark:text-violet-300"
            title={
              activeEnv?.mock?.passthrough
                ? `Requests are answered by "${mockServer.name}" when a route matches, otherwise by the real API`
                : `Requests are answered by the mock server "${mockServer.name}"`
            }
            aria-label={`Mocking with ${mockServer.name}`}
          >
            <Server className="h-3.5 w-3.5" />
            Mock: {mockServer.name}
          </button>
        )}
        <label className="flex items-center gap-1.5 rounded-md border border-line bg-canvas px-2 py-1 text-sm focus-within:border-brand-500">
          <Globe className="h-4 w-4 text-muted" />
          <select
            value={activeId ?? ""}
            onChange={(e) => setActive(e.target.value || null)}
            className="max-w-40 bg-transparent outline-none"
            aria-label="Active environment"
          >
            <option value="">No environment</option>
            {environments.map((env) => (
              <option key={env.id} value={env.id}>
                {env.name || "Untitled"}
              </option>
            ))}
          </select>
        </label>
        <button
          onClick={() => setManaging(true)}
          className="rounded-md p-2 text-fg-soft hover:bg-hover"
          aria-label="Manage environments"
          title="Manage environments"
        >
          <Settings2 className="h-4 w-4" />
        </button>
        <button
          onClick={() => openCookies(true)}
          className="relative rounded-md p-2 text-fg-soft hover:bg-hover"
          aria-label="Manage cookies"
          title="Manage cookies: the cookies responses set, sent with later requests"
        >
          <Cookie className="h-4 w-4" />
          {cookieCount > 0 && (
            <span className="absolute top-0.5 right-0.5 min-w-3.5 rounded-full bg-brand-600 px-1 text-center text-[9px] leading-3.5 font-semibold text-white">
              {cookieCount}
            </span>
          )}
        </button>

        <button
          onClick={() => setNetworkOpen(true)}
          className="rounded-md p-2 text-fg-soft hover:bg-hover"
          aria-label="Network settings"
          title="Network settings: proxy and certificates"
        >
          <Network className="h-4 w-4" />
        </button>

        {wide && (
          <button
            onClick={() => setSideBySide(!sideBySide)}
            aria-label="Side-by-side layout"
            aria-pressed={sideBySide}
            title="Put the request and response next to each other"
            className={cn(
              "rounded-md p-2 hover:bg-hover",
              sideBySide ? "bg-hover text-fg" : "text-fg-soft",
            )}
          >
            <Columns2 className="h-4 w-4" />
          </button>
        )}

        <div
          role="radiogroup"
          aria-label="Theme"
          className="flex rounded-lg bg-hover p-0.5"
        >
          {(
            [
              ["light", "Light", Sun],
              ["dark", "Dark", Moon],
              ["system", "Auto (follow system)", Monitor],
            ] as [Theme, string, typeof Sun][]
          ).map(([value, label, Icon]) => (
            <button
              key={value}
              role="radio"
              aria-checked={theme === value}
              aria-label={label}
              title={label}
              onClick={() => setTheme(value)}
              className={cn(
                "rounded-md p-1.5",
                theme === value
                  ? "bg-thumb text-fg shadow-sm"
                  : "text-muted hover:text-fg",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
        <Shortcuts />
        <Menu
          label="Backup and restore"
          items={[
            {
              label: "Back up all data",
              title:
                "Download your collections, environments, history and mock servers as one JSON file. Secret variable values are left out.",
              icon: <DatabaseBackup className="h-3.5 w-3.5" />,
              onSelect: () => backUp(false),
            },
            {
              label: "Back up with secret values",
              title:
                "The same, but including the values of secret variables. Keep this file private.",
              icon: <DatabaseBackup className="h-3.5 w-3.5" />,
              onSelect: () => backUp(true),
            },
            {
              label: "Restore from backup",
              title:
                "Add everything from a backup file. Nothing you already have is changed or removed.",
              icon: <ArchiveRestore className="h-3.5 w-3.5" />,
              onSelect: () => setRestoring(true),
            },
          ]}
        />
      </div>

      <EnvironmentModal open={managing} onClose={() => setManaging(false)} />
      {networkOpen && (
        <NetworkSettingsDialog onClose={() => setNetworkOpen(false)} />
      )}
      {restoring && (
        <ImportDialog
          title="Restore from backup"
          onClose={() => setRestoring(false)}
        />
      )}
    </header>
  );
}
