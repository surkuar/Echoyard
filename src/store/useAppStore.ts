"use client";

import { runAssertions, summarize } from "@/lib/assertions";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { withEffectiveAuth } from "@/lib/auth";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import {
  responseCookieSources,
  storeCookies,
  withJarCookies,
  type StoredCookie,
} from "@/lib/cookieJar";
import type {
  AuthConfig,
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
import {
  type Backup,
  mergeBackup,
  type RestoreResult,
} from "@/lib/formats/backup";
import { newMockRoute, planMockRequest, uniqueSlug } from "@/lib/mock";
import { createSafeStorage, isQuotaError } from "@/lib/safeStorage";
import { paramsFromUrl, urlWithParams } from "@/lib/url";
import { newRequest, uid } from "@/lib/utils";
import { variableMap, withDynamicVariables } from "@/lib/variables";
import { FileError, attachFileData } from "@/lib/fileStore";
import { DEFAULT_TIMEOUT_MS, clampTimeout } from "@/lib/timeout";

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

/** Something that can replace the open draft. */
export type OpenTarget =
  | { kind: "request"; id: string }
  | { kind: "history"; id: string }
  | { kind: "draft"; draft: RequestDraft }
  | { kind: "new" };

/** Requests in flight, by draft id, so they can be cancelled. */
const inFlight = new Map<string, AbortController>();

/** A draft as compared for unsaved changes (its collection link aside). */
export const draftSnapshot = (draft: RequestDraft): string =>
  JSON.stringify({ ...draft, savedId: undefined });

/**
 * Whether the open draft has edits that replacing it would lose: compared to
 * its saved copy when it has one, otherwise to how it was when opened.
 */
export function isDraftDirty(
  s: Pick<AppState, "draft" | "collections" | "draftBaseline">,
): boolean {
  const saved = s.draft.savedId
    ? findNode(s.collections, s.draft.savedId)
    : undefined;
  if (saved?.type === "request")
    return draftSnapshot(saved.request) !== draftSnapshot(s.draft);
  return (
    s.draftBaseline !== undefined && s.draftBaseline !== draftSnapshot(s.draft)
  );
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
  /** draftSnapshot() of the draft when it was opened, for unsaved drafts. */
  draftBaseline?: string;
  /**
   * Set when opening something else was put on hold because the draft has
   * unsaved changes. Resolve with continueOpen() or cancelOpen().
   */
  pendingOpen: OpenTarget | null;
  continueOpen: () => void;
  cancelOpen: () => void;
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
  /**
   * Add an environment with these variables (e.g. a Postman collection's)
   * and make it active if none is.
   */
  importEnvironment: (
    name: string,
    variables: KeyValue[],
  ) => { id: string; name: string; activated: boolean };

  /** Saved requests. Top-level folders are collections. */
  collections: CollectionFolder[];
  addCollection: (name: string) => string;
  importCollection: (collection: CollectionFolder) => void;
  addFolder: (parentId: string, name: string) => string;
  /** Set the auth that a folder's or collection's Inherit requests use. */
  setFolderAuth: (id: string, auth: AuthConfig) => void;
  /** Add an empty request to a folder and open it. Returns its id. */
  addRequest: (folderId: string, name?: string) => string;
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
  /** Open an unsaved request (e.g. one parsed from a cURL command). */
  openDraft: (draft: RequestDraft) => void;
  /**
   * Add everything in a backup (collections, environments, history and mock
   * servers) to what's there, without replacing anything.
   */
  restoreBackup: (backup: Backup) => RestoreResult["added"];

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

  /** Last result from the proxy for the open draft. Not persisted. */
  result: ProxyResult | null;
  /** Ids of drafts with a request in flight. */
  sendingIds: string[];
  /** The folder or collection whose auth dialog is open (not persisted). */
  folderAuthId: string | null;
  editFolderAuth: (id: string | null) => void;
  /** Cookies kept from responses and sent with later requests (#25). */
  cookieJar: StoredCookie[];
  setCookieJar: (jar: StoredCookie[]) => void;
  /** Whether the Cookies dialog is open (not persisted). */
  cookieManagerOpen: boolean;
  openCookieManager: (open: boolean) => void;
  send: () => Promise<void>;
  /** Stop the open draft's request in flight, if any. */
  cancelSend: () => void;
  /** Timeout for requests that don't set their own, in ms. */
  defaultTimeoutMs: number;
  setDefaultTimeoutMs: (ms: number) => void;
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
    ...(result.ok && result.tests?.length
      ? { tests: summarize(result.tests) }
      : {}),
  };
  return [entry, ...history].slice(0, HISTORY_LIMIT);
}

/** True while the open draft's request is in flight. */
export const selectSending = (s: AppState): boolean =>
  s.sendingIds.includes(s.draft.id);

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

      /** Replace the open draft with `target`, discarding unsaved edits. */
      const openTarget = (target: OpenTarget) => {
        let draft: RequestDraft;
        if (target.kind === "new") draft = newRequest();
        else if (target.kind === "draft")
          draft = { ...structuredClone(target.draft), savedId: undefined };
        else if (target.kind === "request") {
          const node = findNode(get().collections, target.id);
          if (node?.type !== "request") return;
          draft = { ...structuredClone(node.request), savedId: target.id };
        } else {
          const entry = get().history.find((h) => h.id === target.id);
          if (!entry) return;
          draft = { ...structuredClone(entry.request), savedId: undefined };
        }
        set({ draft, draftBaseline: draftSnapshot(draft), result: null });
      };

      /** Open `target`, first asking (via pendingOpen) if edits would be lost. */
      const requestOpen = (target: OpenTarget) => {
        const s = get();
        // Re-opening the request that's already open keeps its edits.
        if (target.kind === "request" && s.draft.savedId === target.id) return;
        if (isDraftDirty(s)) set({ pendingOpen: target });
        else openTarget(target);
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
        defaultTimeoutMs: DEFAULT_TIMEOUT_MS,
        setDefaultTimeoutMs: (ms) =>
          set({ defaultTimeoutMs: clampTimeout(ms) ?? DEFAULT_TIMEOUT_MS }),
        resolvedTheme: "dark",
        setResolvedTheme: (resolvedTheme) => set({ resolvedTheme }),
        storageError: null,

        ...(() => {
          const draft = newRequest({
            url: "https://jsonplaceholder.typicode.com/todos?userId=1",
            params: [row("userId", "1")],
          });
          return { draft, draftBaseline: draftSnapshot(draft) };
        })(),
        pendingOpen: null,
        continueOpen: () => {
          const target = get().pendingOpen;
          set({ pendingOpen: null });
          if (target) openTarget(target);
        },
        cancelOpen: () => set({ pendingOpen: null }),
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

        importEnvironment: (name, variables) => {
          const taken = new Set(get().environments.map((e) => e.name));
          let unique = name || "Imported";
          for (let n = 2; taken.has(unique); n++) unique = `${name} (${n})`;
          const env: Environment = { id: uid(), name: unique, variables };
          const activated = get().activeEnvironmentId === null;
          set((s) => ({
            environments: [...s.environments, env],
            ...(activated ? { activeEnvironmentId: env.id } : {}),
          }));
          return { id: env.id, name: unique, activated };
        },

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
        setFolderAuth: (id, auth) =>
          set((s) => ({
            collections: updateNode(s.collections, id, (n) =>
              n.type === "folder" ? { ...n, auth } : n,
            ),
          })),
        addRequest: (folderId, name = "New request") => {
          const id = uid();
          // Requests made in a collection use its auth unless changed.
          const request = newRequest({ name, auth: { type: "inherit" } });
          set((s) => ({
            collections: insertNode(s.collections, folderId, {
              id,
              type: "request",
              request: { ...request, savedId: id },
            }),
          }));
          requestOpen({ kind: "request", id });
          return id;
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
              draftBaseline: draftSnapshot(draft),
              collections: insertNode(s.collections, folderId, {
                id,
                type: "request",
                request: structuredClone(draft),
              }),
            };
          }),
        openRequest: (id) => requestOpen({ kind: "request", id }),
        newDraft: () => requestOpen({ kind: "new" }),
        openDraft: (draft) => requestOpen({ kind: "draft", draft }),
        restoreBackup: (backup) => {
          const s = get();
          const result = mergeBackup(
            {
              collections: s.collections,
              environments: s.environments,
              history: s.history,
              mockServers: s.mockServers,
            },
            backup,
            HISTORY_LIMIT,
          );
          set({
            collections: result.collections,
            environments: result.environments,
            history: result.history,
            mockServers: result.mockServers,
          });
          for (const m of result.addedMockServers) syncMockServer(m.id);
          return result.added;
        },

        history: [],
        openHistory: (id) => requestOpen({ kind: "history", id }),
        deleteHistory: (id) =>
          set((s) => ({ history: s.history.filter((h) => h.id !== id) })),
        clearHistory: () => set({ history: [] }),

        resolvedRequest: () =>
          buildProxyRequest(
            withEffectiveAuth(get().draft, get().collections),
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
        sendingIds: [],
        folderAuthId: null,
        editFolderAuth: (id) => set({ folderAuthId: id }),
        cookieJar: [],
        setCookieJar: (jar) => set({ cookieJar: jar }),
        cookieManagerOpen: false,
        openCookieManager: (open) => set({ cookieManagerOpen: open }),
        send: async () => {
          // Record what was sent, even if the user switches requests or keeps
          // editing while it's in flight (#13).
          // Inherited auth is resolved now, so history keeps what was sent.
          const sent = withEffectiveAuth(
            structuredClone(get().draft),
            get().collections,
          );
          if (get().sendingIds.includes(sent.id)) return;
          set((s) => ({
            sendingIds: [...s.sendingIds, sent.id],
            // A sent draft can be reopened from history, so it isn't lost.
            ...(isDraftDirty(s) && !s.draft.savedId
              ? { draftBaseline: draftSnapshot(s.draft) }
              : {}),
          }));
          const finish = (result: ProxyResult) =>
            set((s) => ({
              history: addToHistory(s.history, sent, result),
              // Only show it if that request is still the one open.
              ...(s.draft.id === sent.id ? { result } : {}),
            }));
          const started = performance.now();
          const controller = new AbortController();
          inFlight.set(sent.id, controller);
          try {
            await flushMockSyncs();
            const request = await attachFileData(
              buildProxyRequest(
                sent,
                withDynamicVariables(
                  variableMap(selectActiveEnvironment(get())),
                ),
              ),
            );
            const withCookies =
              sent.sendCookies === false
                ? request
                : withJarCookies(request, get().cookieJar);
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
              body: JSON.stringify({
                ...withCookies,
                url: plan.url,
                timeoutMs: request.timeoutMs ?? get().defaultTimeoutMs,
              }),
              signal: controller.signal,
            });
            let result = (await res.json()) as ProxyResult;
            if (result.ok && plan.mock) result = { ...result, mock: plan.mock };
            if (result.ok && result.cookies.length) {
              // A mock answers for the request's own URL.
              const sources = responseCookieSources(
                result,
                plan.mock ? request.url : result.url,
              );
              set((s) => ({ cookieJar: storeCookies(s.cookieJar, sources) }));
            }
            if (result.ok && sent.assertions?.length) {
              const tests = runAssertions(
                sent.assertions,
                result,
                variableMap(selectActiveEnvironment(get())),
              );
              if (tests.length) result = { ...result, tests };
            }
            finish(result);
          } catch (err) {
            const timeMs = Math.round(performance.now() - started);
            if (controller.signal.aborted) {
              // Cancelled: show it, but don't add it to history.
              set((s) =>
                s.draft.id === sent.id
                  ? {
                      result: { ok: false, error: "Request cancelled", timeMs },
                    }
                  : {},
              );
              return;
            }
            const result: ProxyResult = {
              ok: false,
              error:
                err instanceof FileError
                  ? err.message
                  : `Could not reach the local proxy: ${(err as Error).message}`,
              timeMs,
            };
            finish(result);
          } finally {
            if (inFlight.get(sent.id) === controller) inFlight.delete(sent.id);
            set((s) => ({
              sendingIds: s.sendingIds.filter((id) => id !== sent.id),
            }));
          }
        },
        cancelSend: () => inFlight.get(get().draft.id)?.abort(),
      };
    },
    {
      name: STORAGE_KEY,
      version: 3,
      storage: createJSONStorage(() => appStorage),
      partialize: (s) => ({
        theme: s.theme,
        defaultTimeoutMs: s.defaultTimeoutMs,
        draft: s.draft,
        draftBaseline: s.draftBaseline,
        environments: s.environments,
        activeEnvironmentId: s.activeEnvironmentId,
        collections: s.collections,
        history: s.history,
        cookieJar: s.cookieJar,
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
