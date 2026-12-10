"use client";

import { Moon, Sun, Zap, Globe } from "lucide-react";
import { useAppStore } from "@/store/useAppStore";

export default function Header() {
  const theme = useAppStore((s) => s.theme);
  const toggleTheme = useAppStore((s) => s.toggleTheme);

  return (
    <header className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-200 px-4 dark:border-zinc-800">
      <div className="flex items-center gap-2 font-semibold">
        <Zap className="h-5 w-5 text-orange-500" />
        <span>API Tester</span>
      </div>

      <div className="flex items-center gap-2">
        {/* Environment switcher: wired up in step 2. */}
        <label className="flex items-center gap-1.5 rounded-md border border-zinc-200 px-2 py-1 text-sm dark:border-zinc-800">
          <Globe className="h-4 w-4 text-zinc-500" />
          <select
            disabled
            className="bg-transparent text-zinc-500 outline-none"
            aria-label="Active environment"
          >
            <option>No environment</option>
          </select>
        </label>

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
    </header>
  );
}
