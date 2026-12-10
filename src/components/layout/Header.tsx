"use client";

import { useState } from "react";
import { Globe, Moon, Settings2, Sun, Zap } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";
import EnvironmentModal from "@/components/environments/EnvironmentModal";

export default function Header() {
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);
  const environments = useAppStore((s) => s.environments);
  const activeId = useAppStore((s) => s.activeEnvironmentId);
  const setActive = useAppStore((s) => s.setActiveEnvironment);
  const [managing, setManaging] = useState(false);

  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-4 dark:border-zinc-800">
      <div className="flex items-center gap-2 font-semibold">
        <Zap className="h-5 w-5 text-orange-500" />
        <span>API Tester</span>
      </div>

      <div className="flex items-center gap-2">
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

        <button
          onClick={toggleTheme}
          className="rounded-md p-2 text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800"
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} mode`}
          title="Toggle theme"
        >
          {theme === "dark" ? (
            <Sun className="h-4 w-4" />
          ) : (
            <Moon className="h-4 w-4" />
          )}
        </button>
      </div>

      <EnvironmentModal open={managing} onClose={() => setManaging(false)} />
    </header>
  );
}
