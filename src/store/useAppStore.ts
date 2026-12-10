"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import type {
  Environment,
  KeyValue,
  ProxyResult,
  RequestDraft,
} from "@/lib/types";
import { paramsFromUrl, urlWithParams } from "@/lib/url";
import { newRequest, uid } from "@/lib/utils";
import { variableMap } from "@/lib/variables";

export type Theme = "light" | "dark";

export const STORAGE_KEY = "api-tester";

export interface AppState {
  theme: Theme;
  toggleTheme: () => void;

  /** The request currently open in the builder. */
  draft: RequestDraft;
  updateDraft: (patch: Partial<RequestDraft>) => void;
  /** Set the URL and re-derive params from its query string. */
  setUrl: (url: string) => void;
  /** Set params and rewrite the URL's query string to match. */
  setParams: (params: KeyValue[]) => void;

  environments: Environment[];
  activeEnvironmentId: string | null;
  setActiveEnvironment: (id: string | null) => void;
  addEnvironment: (name: string) => string;
  updateEnvironment: (
    id: string,
    patch: Partial<Omit<Environment, "id">>,
  ) => void;
  deleteEnvironment: (id: string) => void;

  /** Last result from the proxy. Not persisted. */
  result: ProxyResult | null;
  sending: boolean;
  send: () => Promise<void>;
}

const row = (key: string, value: string): KeyValue => ({
  id: uid(),
  key,
  value,
  enabled: true,
});

function defaultEnvironments(): Environment[] {
  return [
    {
      id: uid(),
      name: "Development",
      variables: [
        row("baseUrl", "http://localhost:4000"),
        row("token", "dev-token"),
      ],
    },
    {
      id: uid(),
      name: "Staging",
      variables: [
        row("baseUrl", "https://staging.example.com"),
        row("token", ""),
      ],
    },
    {
      id: uid(),
      name: "Production",
      variables: [row("baseUrl", "https://api.example.com"), row("token", "")],
    },
  ];
}

export function selectActiveEnvironment(s: AppState): Environment | undefined {
  return s.environments.find((e) => e.id === s.activeEnvironmentId);
}

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => ({
      theme: "dark",
      toggleTheme: () =>
        set((s) => ({ theme: s.theme === "dark" ? "light" : "dark" })),

      draft: newRequest({
        url: "https://jsonplaceholder.typicode.com/todos?userId=1",
        params: [row("userId", "1")],
      }),
      updateDraft: (patch) => set((s) => ({ draft: { ...s.draft, ...patch } })),
      setUrl: (url) =>
        set((s) => ({
          draft: {
            ...s.draft,
            url,
            params: paramsFromUrl(url, s.draft.params),
          },
        })),
      setParams: (params) =>
        set((s) => ({
          draft: {
            ...s.draft,
            params,
            url: urlWithParams(s.draft.url, params),
          },
        })),

      environments: defaultEnvironments(),
      activeEnvironmentId: null,
      setActiveEnvironment: (id) => set({ activeEnvironmentId: id }),
      addEnvironment: (name) => {
        const env: Environment = { id: uid(), name, variables: [] };
        set((s) => ({ environments: [...s.environments, env] }));
        return env.id;
      },
      updateEnvironment: (id, patch) =>
        set((s) => ({
          environments: s.environments.map((e) =>
            e.id === id ? { ...e, ...patch } : e,
          ),
        })),
      deleteEnvironment: (id) =>
        set((s) => ({
          environments: s.environments.filter((e) => e.id !== id),
          activeEnvironmentId:
            s.activeEnvironmentId === id ? null : s.activeEnvironmentId,
        })),

      result: null,
      sending: false,
      send: async () => {
        if (get().sending) return;
        set({ sending: true });
        const started = performance.now();
        try {
          const vars = variableMap(selectActiveEnvironment(get()));
          const res = await fetch("/api/proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(buildProxyRequest(get().draft, vars)),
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
      version: 2,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({
        theme: s.theme,
        draft: s.draft,
        environments: s.environments,
        activeEnvironmentId: s.activeEnvironmentId,
      }),
      migrate: (persisted, version) => {
        const state = persisted as Partial<AppState>;
        if (version < 2 && state.draft) {
          // v1 drafts had no params synced from the URL.
          state.draft = {
            ...state.draft,
            params: paramsFromUrl(state.draft.url, []),
          };
        }
        return state as AppState;
      },
      // Rehydrated manually after mount to avoid SSR/client mismatches.
      skipHydration: true,
    },
  ),
);
