"use client";

import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import type {
  CollectionFolder,
  CollectionNode,
  Environment,
  HistoryEntry,
  KeyValue,
  MockRoute,
  MockServer,
  ProxyRequest,
  ProxyResult,
  RequestDraft,
} from "@/lib/types";
import {
  cloneWithNewIds,
  findNode,
  findPath,
  insertNode,
  moveNode,
  removeNode,
  renameNode,
  updateNode,
} from "@/lib/tree";
import { newMockRoute, planMockRequest, uniqueSlug } from "@/lib/mock";
import { createSafeStorage, isQuotaError } from "@/lib/safeStorage";
import { paramsFromUrl, urlWithParams } from "@/lib/url";
import { newRequest, uid } from "@/lib/utils";
import { variableMap } from "@/lib/variables";

/** "system" follows the OS colour scheme. */
export type Theme = "light" | "dark" | "system";

export const STORAGE_KEY = "echoyard";
/** Where data was saved before the app was renamed to Echoyard. */
export const LEGACY_STORAGE_KEY = "api-tester";

/** Move data saved under the old name to the new key, once. */
export function migrateLegacyStorage(storage: Storage = localStorage): void {
  const legacy = storage.getItem(LEGACY_STORAGE_KEY);
  if (legacy === null) return;
  if (storage.getItem(STORAGE_KEY) === null)
    storage.setItem(STORAGE_KEY, legacy);
  storage.removeItem(LEGACY_STORAGE_KEY);
}

export interface AppState {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** The theme actually shown ("system" resolved). Not persisted. */
  resolvedTheme: "light" | "dark";
  setResolvedTheme: (theme: "light" | "dark") => void;
  /** Why the last save to localStorage failed, if it did. Not persisted. */
  storageError: string | null;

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

  /** Saved requests. Top-level folders are collections. */
  collections: CollectionFolder[];
  addCollection: (name: string) => string;
  importCollection: (collection: CollectionFolder) => void;
  addFolder: (parentId: string, name: string) => string;
  renameItem: (id: string, name: string) => void;
  deleteItem: (id: string) => void;
  duplicateItem: (id: string) => void;
  moveItem: (id: string, targetFolderId: string | null, index?: number) => void;
  /** Overwrite the saved copy of the open draft (if it has one). */
  saveDraft: () => boolean;
  /** Save the open draft as a new request in `folderId`. */
  saveDraftAs: (folderId: string, name: string) => void;
  openRequest: (id: string) => void;
  newDraft: () => void;

  history: HistoryEntry[];
  openHistory: (id: string) => void;
  deleteHistory: (id: string) => void;
  clearHistory: () => void;

  /** The draft resolved against the active environment, as sent. */
  resolvedRequest: () => ProxyRequest;

  /** Mock servers. Stored on the server (see /api/mocks), not persisted here. */
  mockServers: MockServer[];
  mocksLoaded: boolean;
  /** Last error saving or loading mocks, if any. */
  mockError: string | null;
  loadMocks: () => Promise<void>;
  addMockServer: (name: string) => string;
  updateMockServer: (
    id: string,
    patch: Partial<Pick<MockServer, "name" | "slug">>,
  ) => void;
  deleteMockServer: (id: string) => void;
  /** Add a route (optionally prefilled) and return its id. */
  addMockRoute: (serverId: string, route?: Partial<MockRoute>) => string;
  updateMockRoute: (
    serverId: string,
    routeId: string,
    patch: Partial<Omit<MockRoute, "id">>,
  ) => void;
  deleteMockRoute: (serverId: string, routeId: string) => void;
  duplicateMockRoute: (serverId: string, routeId: string) => void;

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

export const HISTORY_LIMIT = 100;
/** Raw bodies longer than this (in characters) aren't kept in history. */
export const HISTORY_BODY_LIMIT = 32 * 1024;
const MOCK_SYNC_DELAY_MS = 400;

/** Pending saves of mock servers to the API, keyed by server id. */
const pendingMockSyncs = new Map<
  string,
  { timer: ReturnType<typeof setTimeout>; run: () => Promise<void> }
>();

/** Save any pending mock changes now (e.g. before sending a request). */
export async function flushMockSyncs(): Promise<void> {
  const runs = [...pendingMockSyncs.values()];
  pendingMockSyncs.clear();
  for (const p of runs) clearTimeout(p.timer);
  await Promise.all(runs.map((p) => p.run()));
}

async function apiError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // fall through
  }
  return `HTTP ${res.status}`;
}

/** Prepend a sent request to history, newest first, capped at HISTORY_LIMIT. */
export function addToHistory(
  history: HistoryEntry[],
  draft: RequestDraft,
  result: ProxyResult,
): HistoryEntry[] {
  const mocked = result.ok && result.mock ? { mocked: true } : {};
  const request = structuredClone({ ...draft, savedId: undefined });
  // Big bodies would fill localStorage quickly (#17), so leave them out.
  const bodyDropped = request.body.raw.length > HISTORY_BODY_LIMIT;
  if (bodyDropped) request.body.raw = "";
  const entry: HistoryEntry = {
    id: uid(),
    sentAt: new Date().toISOString(),
    request,
    ...(bodyDropped ? { bodyDropped: true } : {}),
    ...(result.ok
      ? { status: result.status, timeMs: result.timeMs }
      : { error: result.error, timeMs: result.timeMs }),
    ...mocked,
  };
  return [entry, ...history].slice(0, HISTORY_LIMIT);
}

export function selectActiveEnvironment(s: AppState): Environment | undefined {
  return s.environments.find((e) => e.id === s.activeEnvironmentId);
}

/**
 * localStorage for the persisted state: batched writes that never throw. When
 * a write fails, `storageError` explains it (and clears once one succeeds).
 */
export const appStorage = createSafeStorage(
  () => localStorage,
  (error) => {
    const message = !error
      ? null
      : isQuotaError(error)
        ? "Browser storage is full, so recent changes aren't being saved. Clear history or export and delete collections you don't need."
        : `Changes couldn't be saved: ${error.message}`;
    if (useAppStore.getState().storageError !== message)
      useAppStore.setState({ storageError: message });
  },
);

export const useAppStore = create<AppState>()(
  persist(
    (set, get) => {
      /** Save one mock server to the API after a short pause in editing. */
      const syncMockServer = (id: string) => {
        const run = async () => {
          pendingMockSyncs.delete(id);
          const server = get().mockServers.find((s) => s.id === id);
          if (!server) return;
          try {
            const res = await fetch(`/api/mocks/${encodeURIComponent(id)}`, {
              method: "PUT",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(server),
            });
            set({
              mockError: res.ok
                ? null
                : `Couldn't save "${server.name}": ${await apiError(res)}`,
            });
          } catch (err) {
            set({
              mockError: `Couldn't save "${server.name}": ${(err as Error).message}`,
            });
          }
        };
        const prev = pendingMockSyncs.get(id);
        if (prev) clearTimeout(prev.timer);
        pendingMockSyncs.set(id, {
          timer: setTimeout(() => void run(), MOCK_SYNC_DELAY_MS),
          run,
        });
      };

      const mapServer = (id: string, fn: (s: MockServer) => MockServer) => {
        set((s) => ({
          mockServers: s.mockServers.map((m) => (m.id === id ? fn(m) : m)),
        }));
        syncMockServer(id);
      };

      return {
        theme: "system",
        setTheme: (theme) => set({ theme }),
        resolvedTheme: "dark",
        setResolvedTheme: (resolvedTheme) => set({ resolvedTheme }),
        storageError: null,

        draft: newRequest({
          url: "https://jsonplaceholder.typicode.com/todos?userId=1",
          params: [row("userId", "1")],
        }),
        updateDraft: (patch) =>
          set((s) => ({ draft: { ...s.draft, ...patch } })),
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

        collections: [],
        addCollection: (name) => {
          const c: CollectionFolder = {
            id: uid(),
            type: "folder",
            name,
            children: [],
          };
          set((s) => ({ collections: [...s.collections, c] }));
          return c.id;
        },
        importCollection: (collection) =>
          set((s) => ({ collections: [...s.collections, collection] })),
        addFolder: (parentId, name) => {
          const folder: CollectionFolder = {
            id: uid(),
            type: "folder",
            name,
            children: [],
          };
          set((s) => ({
            collections: insertNode(s.collections, parentId, folder),
          }));
          return folder.id;
        },
        renameItem: (id, name) =>
          set((s) => ({
            collections: renameNode(s.collections, id, name),
            draft: s.draft.savedId === id ? { ...s.draft, name } : s.draft,
          })),
        deleteItem: (id) =>
          set((s) => {
            const collections = removeNode(s.collections, id);
            // The open draft stays, but is no longer linked to a saved copy.
            const stillSaved =
              s.draft.savedId && findNode(collections, s.draft.savedId);
            return {
              collections,
              draft: stillSaved ? s.draft : { ...s.draft, savedId: undefined },
            };
          }),
        duplicateItem: (id) =>
          set((s) => {
            const node = findNode(s.collections, id);
            if (!node) return {};
            const copy = cloneWithNewIds(node, uid);
            const renamed: CollectionNode =
              copy.type === "folder"
                ? { ...copy, name: `${copy.name} copy` }
                : {
                    ...copy,
                    request: {
                      ...copy.request,
                      name: `${copy.request.name} copy`,
                    },
                  };
            const isRoot = s.collections.some((c) => c.id === id);
            if (isRoot)
              return {
                collections: [...s.collections, renamed as CollectionFolder],
              };
            const parentId = findPath(s.collections, id)?.at(-1);
            if (!parentId) return {};
            const parent = findNode(
              s.collections,
              parentId,
            ) as CollectionFolder;
            const at = parent.children.findIndex((c) => c.id === id) + 1;
            return {
              collections: insertNode(s.collections, parentId, renamed, at),
            };
          }),
        moveItem: (id, targetFolderId, index) =>
          set((s) => ({
            collections: moveNode(s.collections, id, targetFolderId, index),
          })),
        saveDraft: () => {
          const { draft, collections } = get();
          if (
            !draft.savedId ||
            findNode(collections, draft.savedId)?.type !== "request"
          ) {
            return false;
          }
          set({
            collections: updateNode(collections, draft.savedId, (n) => ({
              ...n,
              type: "request",
              request: structuredClone(draft),
            })),
          });
          return true;
        },
        saveDraftAs: (folderId, name) =>
          set((s) => {
            const id = uid();
            const draft: RequestDraft = {
              ...s.draft,
              id: uid(),
              name,
              savedId: id,
            };
            return {
              draft,
              collections: insertNode(s.collections, folderId, {
                id,
                type: "request",
                request: structuredClone(draft),
              }),
            };
          }),
        openRequest: (id) => {
          const node = findNode(get().collections, id);
          if (node?.type !== "request") return;
          set({
            draft: { ...structuredClone(node.request), savedId: id },
            result: null,
          });
        },
        newDraft: () => set({ draft: newRequest(), result: null }),

        history: [],
        openHistory: (id) => {
          const entry = get().history.find((h) => h.id === id);
          if (!entry) return;
          set({
            draft: { ...structuredClone(entry.request), savedId: undefined },
            result: null,
          });
        },
        deleteHistory: (id) =>
          set((s) => ({ history: s.history.filter((h) => h.id !== id) })),
        clearHistory: () => set({ history: [] }),

        resolvedRequest: () =>
          buildProxyRequest(
            get().draft,
            variableMap(selectActiveEnvironment(get())),
          ),

        mockServers: [],
        mocksLoaded: false,
        mockError: null,
        loadMocks: async () => {
          try {
            const res = await fetch("/api/mocks", { cache: "no-store" });
            if (!res.ok) throw new Error(await apiError(res));
            set({
              mockServers: (await res.json()) as MockServer[],
              mocksLoaded: true,
              mockError: null,
            });
          } catch (err) {
            set({
              mocksLoaded: true,
              mockError: `Couldn't load mock servers: ${(err as Error).message}`,
            });
          }
        },
        addMockServer: (name) => {
          const server: MockServer = {
            id: uid(),
            name,
            slug: uniqueSlug(
              name,
              get().mockServers.map((m) => m.slug),
            ),
            routes: [],
          };
          set((s) => ({ mockServers: [...s.mockServers, server] }));
          syncMockServer(server.id);
          return server.id;
        },
        updateMockServer: (id, patch) =>
          mapServer(id, (m) => ({ ...m, ...patch })),
        deleteMockServer: (id) => {
          const pending = pendingMockSyncs.get(id);
          if (pending) clearTimeout(pending.timer);
          pendingMockSyncs.delete(id);
          set((s) => ({
            mockServers: s.mockServers.filter((m) => m.id !== id),
            // Environments that used it go back to the real API.
            environments: s.environments.map((e) =>
              e.mock?.serverId === id
                ? { ...e, mock: { ...e.mock, serverId: null } }
                : e,
            ),
          }));
          fetch(`/api/mocks/${encodeURIComponent(id)}`, {
            method: "DELETE",
          }).then(
            async (res) => {
              if (!res.ok && res.status !== 404)
                set({
                  mockError: `Couldn't delete the mock server: ${await apiError(res)}`,
                });
            },
            (err: Error) =>
              set({
                mockError: `Couldn't delete the mock server: ${err.message}`,
              }),
          );
        },
        addMockRoute: (serverId, route = {}) => {
          const r = newMockRoute(route);
          mapServer(serverId, (m) => ({ ...m, routes: [...m.routes, r] }));
          return r.id;
        },
        updateMockRoute: (serverId, routeId, patch) =>
          mapServer(serverId, (m) => ({
            ...m,
            routes: m.routes.map((r) =>
              r.id === routeId ? { ...r, ...patch } : r,
            ),
          })),
        deleteMockRoute: (serverId, routeId) =>
          mapServer(serverId, (m) => ({
            ...m,
            routes: m.routes.filter((r) => r.id !== routeId),
          })),
        duplicateMockRoute: (serverId, routeId) =>
          mapServer(serverId, (m) => {
            const i = m.routes.findIndex((r) => r.id === routeId);
            if (i === -1) return m;
            const copy: MockRoute = {
              ...structuredClone(m.routes[i]),
              id: uid(),
              name: m.routes[i].name ? `${m.routes[i].name} copy` : "",
            };
            return {
              ...m,
              routes: [
                ...m.routes.slice(0, i + 1),
                copy,
                ...m.routes.slice(i + 1),
              ],
            };
          }),

        result: null,
        sending: false,
        send: async () => {
          if (get().sending) return;
          set({ sending: true });
          const started = performance.now();
          try {
            await flushMockSyncs();
            const request = get().resolvedRequest();
            const plan = planMockRequest({
              url: request.url,
              method: request.method,
              settings: selectActiveEnvironment(get())?.mock,
              servers: get().mockServers,
              origin: window.location.origin,
            });
            const res = await fetch("/api/proxy", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ ...request, url: plan.url }),
            });
            let result = (await res.json()) as ProxyResult;
            if (result.ok && plan.mock) result = { ...result, mock: plan.mock };
            set((s) => ({
              result,
              history: addToHistory(s.history, s.draft, result),
            }));
          } catch (err) {
            const result: ProxyResult = {
              ok: false,
              error: `Could not reach the local proxy: ${(err as Error).message}`,
              timeMs: Math.round(performance.now() - started),
            };
            set((s) => ({
              result,
              history: addToHistory(s.history, s.draft, result),
            }));
          } finally {
            set({ sending: false });
          }
        },
      };
    },
    {
      name: STORAGE_KEY,
      version: 3,
      storage: createJSONStorage(() => appStorage),
      partialize: (s) => ({
        theme: s.theme,
        draft: s.draft,
        environments: s.environments,
        activeEnvironmentId: s.activeEnvironmentId,
        collections: s.collections,
        history: s.history,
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
