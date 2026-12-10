"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import type { ProxyResult, RequestDraft } from "@/lib/types";
import { newRequest } from "@/lib/utils";

export type Theme = "light" | "dark";

export const STORAGE_KEY = "api-tester";

interface AppState {
  theme: Theme;
  toggleTheme: () => void;

  /** The request currently open in the builder. */
  draft: RequestDraft;
  updateDraft: (patch: Partial<RequestDraft>) => void;

  /** Last result from the proxy. Not persisted. */
  result: ProxyResult | null;
  sending: boolean;
  send: () => Promise<void>;
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      theme: "dark",
      toggleTheme: () =>
        set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" })),

      draft: newRequest({
        url: "https://jsonplaceholder.typicode.com/todos/1",
      }),
      updateDraft: (patch) => set((s) => ({ draft: { ...s.draft, ...patch } })),

      result: null,
      sending: false,
      send: async () => {
        if (get().sending) return;
        set({ sending: true });
        const started = performance.now();
        try {
          const res = await fetch("/api/proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildProxyRequest(get().draft)),
          });
          const result = (await res.json()) as ProxyResult;
          set({ result });
        } catch (err) {
          set({
            result: {
              ok: false,
              error: `Could not reach the local proxy: ${(err as Error).message}`,
              timeMs: Math.round(performance.now() - started),
            },
          });
        } finally {
          set({ sending: false });
        }
      },
    }),
    {
      name: STORAGE_KEY,
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ theme: s.theme, draft: s.draft }),
      // Rehydrated manually after mount to avoid SSR/client mismatches.
      skipHydration: true,
    },
  ),
);
