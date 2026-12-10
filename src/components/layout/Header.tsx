"use client";

import { useState } from "react";
import {
  Globe,
  Monitor,
  Moon,
  Server,
  Settings2,
  Sun,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import type { Theme } from "@/store/useAppStore";
import { useAppStore } from "@/store/useAppStore";
import EnvironmentModal from "@/components/environments/EnvironmentModal";

export default function Header() {
  const theme = useAppStore((s) => s.theme);
  const setTheme = useAppStore((s) => s.setTheme);
  const environments = useAppStore((s) => s.environments);
  const activeId = useAppStore((s) => s.activeEnvironmentId);
  const setActive = useAppStore((s) => s.setActiveEnvironment);
  const mockServers = useAppStore((s) => s.mockServers);
  const [managing, setManaging] = useState(false);
  const activeEnv = environments.find((e) => e.id === activeId);
  const mockServer = activeEnv?.mock?.serverId
    ? mockServers.find((m) => m.id === activeEnv.mock?.serverId)
    : undefined;

  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-4 dark:border-zinc-800">
      <div className="flex items-center gap-2 font-semibold">
        <Zap className="h-5 w-5 text-orange-500" />
        <span>Echoyard</span>
      </div>

      <div className="flex items-center gap-2">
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
        <label className="flex items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-1 text-sm dark:border-zinc-800">
          <Globe className="h-4 w-4 text-zinc-500" />
          <select
            value={activeId ?? ""}
            onChange={(e) => setActive(e.target.value || null)}
            className="bg-transparent outline-none"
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
          className="rounded-md p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          aria-label="Manage environments"
          title="Manage environments"
        >
          <Settings2 className="h-4 w-4" />
        </button>

        <div
          role="radiogroup"
          aria-label="Theme"
          className="flex rounded-md border border-zinc-200 p-0.5 dark:border-zinc-800"
        >
          {(
            [
              ["light", "Light", Sun],
              ["dark", "Dark", Moon],
              ["system", "Auto (match system)", Monitor],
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
                "rounded p-1.5",
                theme === value
                  ? "bg-zinc-200 text-zinc-900 dark:bg-zinc-700 dark:text-zinc-100"
                  : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          ))}
        </div>
      </div>

      <EnvironmentModal open={managing} onClose={() => setManaging(false)} />
    </header>
  );
}
