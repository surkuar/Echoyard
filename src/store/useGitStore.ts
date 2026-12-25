"use client";

import { create } from "zustand";
import type { GitAction, GitInfo } from "@/lib/git/types";
import { readError, syncWorkspace, useWorkspaceStore } from "./workspaceSync";

interface GitState {
  /** Null until the server was asked. */
  info: GitInfo | null;
  busy: GitAction["action"] | null;
  /** What the last commit, pull or push said. */
  notice: { text: string; failed: boolean } | null;
  message: string;
  /** Paths left out of the next commit. */
  excluded: string[];
  setMessage: (message: string) => void;
  setIncluded: (paths: string[], included: boolean) => void;
  dismissNotice: () => void;
  refresh: () => Promise<void>;
  run: (action: GitAction) => Promise<void>;
}

/** The Git panel's state (#143), kept while another panel is open. */
export const useGitStore = create<GitState>()((set, get) => {
  /** Counts requests, so a slow answer never replaces a newer one. */
  let latest = 0;
  return {
    info: null,
    busy: null,
    notice: null,
    message: "",
    excluded: [],
    setMessage: (message) => set({ message }),
    setIncluded: (paths, included) =>
      set((s) => {
        const others = s.excluded.filter((p) => !paths.includes(p));
        return { excluded: included ? others : [...others, ...paths] };
      }),
    dismissNotice: () => set({ notice: null }),

    refresh: async () => {
      const mine = ++latest;
      let info: GitInfo;
      try {
        const res = await fetch("/api/git", { cache: "no-store" });
        info = res.ok
          ? ((await res.json()) as GitInfo)
          : { enabled: false, error: await readError(res) };
      } catch {
        // The workspace notices say when the server can't be reached.
        return;
      }
      if (mine === latest) set({ info });
    },

    run: async (action) => {
      if (get().busy) return;
      set({ busy: action.action, notice: null });
      try {
        // What was just saved in the app has to be in the files first.
        await syncWorkspace();
        const unsaved = useWorkspaceStore.getState().error;
        if (unsaved && action.action !== "push") throw new Error(unsaved);
        const res = await fetch("/api/git", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(action),
        });
        if (!res.ok) throw new Error(await readError(res));
        const { output } = (await res.json()) as { output: string };
        set({ notice: { text: output || "Done.", failed: false } });
        if (action.action === "commit") set({ message: "" });
      } catch (err) {
        set({ notice: { text: (err as Error).message, failed: true } });
      }
      // Even a failed pull can change files.
      if (action.action === "pull") await syncWorkspace();
      await get().refresh();
      set({ busy: null });
    },
  };
});
