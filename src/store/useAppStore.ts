"use client";

import type { ShortcutOverrides } from "@/lib/shortcuts";
import { summarize } from "@/lib/assertions";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { withEffectiveAuth } from "@/lib/auth";
import { buildProxyRequest } from "@/lib/buildProxyRequest";
import {
  storeCookies,
  type StoredCookie,
  withJarCookies,
} from "@/lib/cookieJar";
import {
  grantParams,
  isExpired,
  type OAuthToken,
  type TokenStore,
  currentToken,
  requestToken,
  resolveOAuth,
  tokenKey,
  withTokenHeader,
} from "@/lib/oauth2";
import { signIn } from "@/lib/oauthPopup";
import { sendDraft } from "@/lib/sendDraft";
import { previousEntry } from "@/lib/compare";
import { fetchText } from "@/lib/fetchText";
import { readLiveResponse } from "@/lib/sse";
import {
  exampleFromResponse,
  exampleResponse,
  routesFromExamples,
} from "@/lib/examples";
import { type Captured, captureValues } from "@/lib/captures";
import { runAssertions } from "@/lib/assertions";
import { grpcCall, hasAuthorization, withToken } from "@/lib/grpc/request";
import type { GrpcCall } from "@/lib/grpc/types";
import { scriptChain, tidyScripts } from "@/lib/scripts/chain";
import type { SchemaHandle } from "@/lib/graphqlSchema";
import type {
  Assertion,
  AuthConfig,
  CollectionFolder,
  CollectionNode,
  Environment,
  HistoryEntry,
  KeyValue,
  MockRoute,
  MockServer,
  OAuth2Auth,
  ProxyRequest,
  ProxyResponse,
  ProxyResult,
  RequestDraft,
  Scripts,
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
import { clampSize, PANE_SPLIT, SIDEBAR_WIDTH } from "@/lib/layout";
import {
  deleteResponses,
  loadResponse,
  saveResponse,
} from "@/lib/responseStore";
import { paramsFromUrl, urlWithParams } from "@/lib/url";
import { isGrpcUrl, isSocketUrl, newRequest, uid } from "@/lib/utils";
import type { SocketRequest } from "@/lib/socketTypes";
import {
  layeredVariableMap,
  variableLayers,
  type VariableMap,
  variableMap,
  withDynamicVariables,
} from "@/lib/variables";
import { FileError, attachFileData } from "@/lib/fileStore";
import { DEFAULT_TIMEOUT_MS, clampTimeout } from "@/lib/timeout";
import type { SnippetLanguage } from "@/lib/codegen";

export type FolderSettingsTab = "auth" | "variables" | "scripts" | "docs";

/** "system" follows the OS colour scheme. */
export type Theme = "light" | "dark" | "system";

export const STORAGE_KEY = "echoyard";

/** The side of a comparison that is the open tab's response (#96). */
export const CURRENT_RESPONSE = "current";

export type SidebarTab = "collections" | "history" | "mocks" | "git";

/** Two responses being compared: history ids, CURRENT_RESPONSE or "". */
export interface Comparison {
  left: string;
  right: string;
}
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

/** Something that can be opened in a tab. */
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

/** An open request (#24). The active tab's live state is draft/result. */
export interface RequestTab {
  id: string;
  draft: RequestDraft;
  draftBaseline?: string;
  /** The tab's last response, while it's not the active tab. Not persisted. */
  result?: ProxyResult | null;
}

/** Whether a tab has edits that closing it would lose. */
export const isTabDirty = (
  tab: Pick<RequestTab, "draft" | "draftBaseline">,
  collections: CollectionFolder[],
): boolean => isDraftDirty({ ...tab, collections });

/** The tabs, with the active one's live draft, baseline and result. */
export const selectTabs = (
  s: Pick<
    AppState,
    "tabs" | "activeTabId" | "draft" | "draftBaseline" | "result"
  >,
): RequestTab[] =>
  s.tabs.map((t) =>
    t.id === s.activeTabId
      ? {
          ...t,
          draft: s.draft,
          draftBaseline: s.draftBaseline,
          result: s.result,
        }
      : t,
  );

/**
 * A tab whose request has no unsaved edits follows a change to the saved copy; one
 * with edits
 * keeps them. A request that is gone leaves its tab unsaved.
 */
export function followSaved(
  tab: RequestTab,
  before: CollectionFolder[],
  after: CollectionFolder[],
): RequestTab {
  const savedId = tab.draft.savedId;
  if (!savedId) return tab;
  const old = findNode(before, savedId);
  const clean =
    old?.type === "request" &&
    draftSnapshot(old.request) === draftSnapshot(tab.draft);
  const node = findNode(after, savedId);
  if (node?.type !== "request") {
    const draft: RequestDraft = { ...tab.draft, savedId: undefined };
    // Without a saved copy, an empty baseline marks it as unsaved.
    return { ...tab, draft, draftBaseline: clean ? draftSnapshot(draft) : "" };
  }
  if (!clean) return tab;
  const draft = { ...structuredClone(node.request), savedId };
  return { ...tab, draft, draftBaseline: draftSnapshot(draft) };
}

/**
 * Make persisted state consistent: data saved before tabs (or with a
 * missing active tab) gets one tab holding the saved draft.
 */
export function normalizeTabs<
  T extends Partial<
    Pick<AppState, "tabs" | "activeTabId" | "draft" | "draftBaseline">
  >,
>(state: T): T {
  if (!state.draft) return state;
  const tabs = Array.isArray(state.tabs) ? state.tabs : [];
  if (tabs.some((t) => t.id === state.activeTabId)) return state;
  const id = uid();
  return {
    ...state,
    tabs: [
      ...tabs,
      { id, draft: state.draft, draftBaseline: state.draftBaseline },
    ],
    activeTabId: id,
  };
}

export interface SchemaState {
  loading?: boolean;
  schema?: SchemaHandle;
  error?: string;
}

/** A schema belongs to a URL as written, in one environment. */
export const schemaKey = (draft: RequestDraft, environmentId: string | null) =>
  `${environmentId ?? ""}\n${draft.url}`;

export interface AppState {
  shortcutOverrides: ShortcutOverrides;
  setShortcutOverrides: (shortcutOverrides: ShortcutOverrides) => void;
  /** Whether the sidebar column is shown on wide enough windows (#22). */
  sidebarShown: boolean;
  setSidebarShown: (shown: boolean) => void;
  /** Whether the sidebar drawer of narrow windows is open. Not persisted. */
  sidebarDrawerOpen: boolean;
  setSidebarDrawerOpen: (open: boolean) => void;
  sidebarWidth: number;
  setSidebarWidth: (px: number) => void;
  /** Request and response next to each other, on wide windows. */
  sideBySide: boolean;
  setSideBySide: (sideBySide: boolean) => void;
  /** The request pane's share of the space, in percent. */
  paneSplit: number;
  setPaneSplit: (percent: number) => void;

  theme: Theme;
  setTheme: (theme: Theme) => void;
  /** The language last chosen in the Code drawer (#58). */
  snippetLanguage: SnippetLanguage;
  setSnippetLanguage: (lang: SnippetLanguage) => void;
  /** The theme actually shown ("system" resolved). Not persisted. */
  resolvedTheme: "light" | "dark";
  setResolvedTheme: (theme: "light" | "dark") => void;
  /** Why the last save to localStorage failed, if it did. Not persisted. */
  storageError: string | null;

  /** The request currently open in the builder (the active tab's). */
  draft: RequestDraft;
  /** draftSnapshot() of the draft when it was opened, for unsaved drafts. */
  draftBaseline?: string;
  /**
   * Open requests (#24). The active tab's entry may be stale: its live
   * state is `draft`, `draftBaseline` and `result` (see selectTabs).
   */
  tabs: RequestTab[];
  activeTabId: string;
  activateTab: (id: string) => void;
  /** Close a tab, first asking (via pendingClose) if it has unsaved edits. */
  closeTab: (id: string) => void;
  /** Move a tab to another position in the tab strip. */
  moveTab: (id: string, index: number) => void;
  /** The tab waiting for an answer about its unsaved edits. */
  pendingClose: string | null;
  /** Close the pending tab, discarding its edits. */
  confirmClose: () => void;
  cancelClose: () => void;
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
  /** Replace a collection by its synced version (#144). */
  replaceCollection: (collection: CollectionFolder) => void;
  addFolder: (parentId: string, name: string) => string;
  /** Set a folder's or collection's variables (#55). */
  setFolderVariables: (id: string, variables: KeyValue[]) => void;
  /** Set the auth that a folder's or collection's Inherit requests use. */
  setFolderAuth: (id: string, auth: AuthConfig) => void;
  /** Set a folder's or collection's Markdown docs (#93). */
  setFolderDocs: (id: string, docs: string) => void;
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
  /**
   * Values scripts set with vars.set (#47). They win over every other scope
   * and last until the page is closed.
   */
  runtimeVariables: Record<string, string>;
  /** Set a folder's or collection's scripts (#47). */
  setFolderScripts: (id: string, scripts: Scripts) => void;

  /** Variables every request sees, below all other scopes (#55). */
  globals: KeyValue[];
  setGlobals: (globals: KeyValue[]) => void;

  restoreBackup: (backup: Backup) => RestoreResult["added"];

  /** Keep the open tab's response with its request (#88). Throws if it can't. */
  saveExample: (name: string) => void;
  deleteExample: (requestId: string, exampleId: string) => void;
  /** Show an example, read-only, in its request's tab. */
  openExample: (requestId: string, exampleId: string) => void;
  /** A mock server with a route per example; how many routes it got. */
  createMockFromExamples: (folderId: string) => number;
  sidebarTab: SidebarTab;
  setSidebarTab: (tab: SidebarTab) => void;

  /** Save a value picked from the open tab's response (#89). */
  setVariableFromResponse: (value: Captured) => void;
  /** Append only to the exact request that supplied the picked response. */
  appendResponseAssertion: (
    tabId: string,
    draftId: string,
    row: Assertion,
  ) => boolean;

  /** The compare dialog's choices; null while it's closed. Not persisted. */
  compare: Comparison | null;
  setCompare: (compare: Comparison | null) => void;
  /**
   * Compare `id` with an earlier response to the same request, if History has
   * one; the dialog lets either side be changed.
   */
  compareWith: (id: string) => void;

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
  /** Fetched GraphQL schemas (#56), by `schemaKey`; not persisted. */
  graphqlSchemas: Record<string, SchemaState>;
  /** Ask `draft`'s server for its schema, sending its auth and headers. */
  fetchGraphqlSchema: (draft: RequestDraft) => Promise<void>;
  /** The folder or collection whose auth dialog is open (not persisted). */
  folderAuthId: string | null;
  /** The collection whose Sync with spec dialog is open (#144). */
  syncingId: string | null;
  syncWithSpec: (id: string | null) => void;
  /**
   * Read a text document, such as an API spec, through the proxy. The URL can
   * use {{variables}}, including those of the collection `nodeId`.
   */
  fetchDocument: (url: string, nodeId?: string) => Promise<string>;
  /** Which tab of the folder settings dialog opens. */
  folderSettingsTab: FolderSettingsTab;
  editFolderAuth: (id: string | null) => void;
  editFolderVariables: (id: string) => void;
  editFolderDocs: (id: string) => void;
  /** Cookies kept from responses and sent with later requests (#25). */
  cookieJar: StoredCookie[];
  setCookieJar: (jar: StoredCookie[]) => void;
  /** OAuth 2.0 tokens (#52), by `tokenKey`. Never part of an export. */
  oauthTokens: Record<string, OAuthToken>;
  /**
   * Get a token for `config`, its {{variables}} filled in, signing in first
   * if the grant needs it: call that straight from a click.
   */
  getOAuthToken: (
    config: OAuth2Auth,
    signal: AbortSignal,
    options?: { insecure?: boolean },
  ) => Promise<void>;
  clearOAuthToken: (key: string) => void;
  /** Whether the Cookies dialog is open (not persisted). */
  cookieManagerOpen: boolean;
  openCookieManager: (open: boolean) => void;
  send: () => Promise<void>;
  /** What a WebSocket draft sees, dynamic ones included. */
  socketVariables: (draft: RequestDraft) => VariableMap;
  /**
   * What to connect a WebSocket draft with: inherited auth, variables and the
   * cookie jar applied. Throws when it can't be (#57).
   */
  socketRequest: (draft: RequestDraft) => SocketRequest;
  /** The same for a gRPC draft (#98). */
  /**
   * What a stream or Load methods sends, with the OAuth token already held.
   * `needsToken` fails without one.
   */
  grpcRequest: (draft: RequestDraft, needsToken?: boolean) => GrpcCall;
  /** Stop the open draft's request in flight, if any. */
  cancelSend: () => void;
  /**
   * Send a request the way Send does (inherited auth, cookie jar, mocks,
   * assertions) with another environment and extra variables, without
   * touching the open tabs. Used by the collection runner (#49). Rejects
   * only when `signal` aborts.
   */
  executeRequest: (
    draft: RequestDraft,
    options?: {
      /** Undefined: the active one; null: no environment. */
      environmentId?: string | null;
      /** Override the environment's variables (a data file row). */
      variables?: Record<string, string>;
      signal?: AbortSignal;
      addToHistory?: boolean;
    },
  ) => Promise<ProxyResult>;
  /** The collection or folder whose runner is open (not persisted). */
  runnerTargetId: string | null;
  openRunner: (id: string | null) => void;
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
  // Long docs would too, and the saved request still has them.
  if ((request.docs?.length ?? 0) > HISTORY_BODY_LIMIT) delete request.docs;
  // As would examples (#88).
  delete request.examples;
  const entry: HistoryEntry = {
    id: uid(),
    sentAt: new Date().toISOString(),
    request,
    ...(bodyDropped ? { bodyDropped: true } : {}),
    ...(result.ok
      ? {
          status: result.status,
          timeMs: result.timeMs,
          ...(result.timings ? { timings: result.timings } : {}),
        }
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

      /** Make `id` the active tab, saving the current one's live state. */
      const activate = (id: string) => {
        const s = get();
        if (id === s.activeTabId) return;
        const tabs = selectTabs(s);
        const tab = tabs.find((t) => t.id === id);
        if (!tab) return;
        set({
          tabs,
          activeTabId: id,
          draft: tab.draft,
          draftBaseline: tab.draftBaseline,
          result: tab.result ?? null,
        });
      };

      /** Close a tab without asking; the last one is replaced by a new one. */
      const close = (id: string) => {
        const s = get();
        const tabs = selectTabs(s);
        const at = tabs.findIndex((t) => t.id === id);
        if (at === -1) return;
        const rest = tabs.filter((t) => t.id !== id);
        if (rest.length === 0) {
          const draft = newRequest();
          const tab = { id: uid(), draft, draftBaseline: draftSnapshot(draft) };
          set({
            tabs: [tab],
            activeTabId: tab.id,
            draft,
            draftBaseline: tab.draftBaseline,
            result: null,
          });
          return;
        }
        if (id !== s.activeTabId) {
          set({ tabs: rest });
          return;
        }
        const next = rest[Math.min(at, rest.length - 1)];
        set({
          tabs: rest,
          activeTabId: next.id,
          draft: next.draft,
          draftBaseline: next.draftBaseline,
          result: next.result ?? null,
        });
      };

      /**
       * Open `target`: focus the tab a saved request is already open in,
       * else open it in a new tab. An untouched, unsent tab is reused.
       */
      const openTarget = (target: OpenTarget) => {
        let draft: RequestDraft;
        if (target.kind === "new") draft = newRequest();
        else if (target.kind === "draft")
          draft = { ...structuredClone(target.draft), savedId: undefined };
        else if (target.kind === "request") {
          const node = findNode(get().collections, target.id);
          if (node?.type !== "request") return;
          const open = selectTabs(get()).find(
            (t) => t.draft.savedId === target.id,
          );
          if (open) return activate(open.id);
          draft = { ...structuredClone(node.request), savedId: target.id };
        } else {
          const entry = get().history.find((h) => h.id === target.id);
          if (!entry) return;
          // A new id, so this tab is separate from the one that sent it.
          draft = {
            ...structuredClone(entry.request),
            id: uid(),
            savedId: undefined,
          };
        }
        const s = get();
        const baseline = draftSnapshot(draft);
        const reuse =
          !s.draft.savedId &&
          // A response reopened from history can be opened again from there.
          (!s.result || !!s.result.savedAt) &&
          !isDraftDirty(s) &&
          !s.sendingIds.includes(s.draft.id);
        if (reuse) {
          set({ draft, draftBaseline: baseline, result: null });
          return;
        }
        const tabs = selectTabs(s);
        const at = tabs.findIndex((t) => t.id === s.activeTabId) + 1;
        const tab: RequestTab = { id: uid(), draft, draftBaseline: baseline };
        set({
          tabs: [...tabs.slice(0, at), tab, ...tabs.slice(at)],
          activeTabId: tab.id,
          draft,
          draftBaseline: baseline,
          result: null,
        });
      };
      const requestOpen = openTarget;

      /** Show what a history entry got back, in the tab just opened for it. */
      const restoreResponse = async (entry: HistoryEntry, draftId: string) => {
        const saved: ProxyResult | undefined = entry.error
          ? { ok: false, error: entry.error, timeMs: entry.timeMs ?? 0 }
          : await loadResponse(entry.id);
        // Entries from before responses were saved have none.
        if (!saved) return;
        const result: ProxyResult = { ...saved, savedAt: entry.sentAt };
        set((s) => {
          // Don't replace a newer response.
          if (s.sendingIds.includes(draftId)) return {};
          if (s.draft.id === draftId) return s.result ? {} : { result };
          return {
            tabs: s.tabs.map((t) =>
              t.id !== s.activeTabId && t.draft.id === draftId && !t.result
                ? { ...t, result }
                : t,
            ),
          };
        });
      };

      /** Add a sent request to history, and save what it got back. */
      const record = (sent: RequestDraft, result: ProxyResult) => {
        set((s) => ({ history: addToHistory(s.history, sent, result) }));
        if (result.ok) void saveResponse(get().history[0].id, result);
      };

      /** What decides the variables `request` sees with `env`. */
      const scope = (request: RequestDraft, env: Environment | undefined) => ({
        globals: get().globals,
        collections: get().collections,
        environment: env,
        nodeId: request.savedId,
        requestVariables: request.variables,
        runtimeVariables: get().runtimeVariables,
      });

      /** Keep what env.set wrote. New variables are secret: often tokens. */
      const setScriptVariables = (
        environmentId: string,
        values: Record<string, string>,
      ) =>
        set((s) => ({
          environments: s.environments.map((e) => {
            if (e.id !== environmentId) return e;
            const variables = [...e.variables];
            for (const [key, value] of Object.entries(values)) {
              const at = variables.findLastIndex(
                (v) => v.enabled && v.key === key,
              );
              if (at === -1)
                variables.push({
                  id: uid(),
                  key,
                  value,
                  enabled: true,
                  secret: true,
                });
              else variables[at] = { ...variables[at], value };
            }
            return { ...e, variables };
          }),
        }));

      /**
       * Save values taken from a response to `sent`, in their scope or, where
       * that isn't there (no environment, an unsaved request), as runtime.
       */
      const keepVariables = (
        sent: Pick<RequestDraft, "savedId">,
        environmentId: string | undefined,
        values: Captured[],
      ) =>
        set((s) => {
          const runtimeVariables = { ...s.runtimeVariables };
          let { environments, collections } = s;
          const root = sent.savedId
            ? (findPath(collections, sent.savedId)?.[0] ?? sent.savedId)
            : undefined;
          for (const { name, value, scope, secret } of values) {
            const upsert = (rows: KeyValue[] = []): KeyValue[] => {
              const at = rows.findLastIndex((v) => v.enabled && v.key === name);
              if (at === -1)
                return [
                  ...rows,
                  { id: uid(), key: name, value, enabled: true, secret },
                ];
              return rows.map((v, i) =>
                i === at ? { ...v, value, secret: v.secret || secret } : v,
              );
            };
            const env =
              scope === "environment" &&
              environments.some((e) => e.id === environmentId);
            const collection =
              scope === "collection" && !!root && !!findNode(collections, root);
            if (env)
              environments = environments.map((e) =>
                e.id === environmentId
                  ? { ...e, variables: upsert(e.variables) }
                  : e,
              );
            else if (collection)
              collections = updateNode(collections, root!, (n) =>
                n.type === "folder"
                  ? { ...n, variables: upsert(n.variables) }
                  : n,
              );
            // An older runtime value would hide the one just saved.
            if (env || collection) delete runtimeVariables[name];
            else runtimeVariables[name] = value;
          }
          return { runtimeVariables, environments, collections };
        });

      /**
       * Send `sent` (its auth already resolved) through the proxy with `env`
       * and `extra` variables: mocks, the cookie jar and assertions included.
       * Rejects when `signal` aborts or the proxy can't be reached.
       */
      const execute = async (
        sent: RequestDraft,
        env: Environment | undefined,
        extra: Record<string, string>,
        signal?: AbortSignal,
        runScripts = true,
        onStream?: (partial: ProxyResponse) => void,
      ): Promise<ProxyResult> => {
        if (sent.kind === "grpc") return executeGrpc(sent, env, extra, signal);
        // Read again each time: scripts change variables while sending.
        const current = () => get().environments.find((e) => e.id === env?.id);
        const result = await sendDraft(
          sent,
          () => ({
            ...layeredVariableMap(variableLayers(scope(sent, current()))),
            ...get().runtimeVariables,
            // A data row overrides every other scope, as documented (#104).
            ...extra,
          }),
          {
            scripts: {
              chain: runScripts ? scriptChain(get().collections, sent) : [],
              environment: () => {
                const e = current();
                return e ? { name: e.name, variables: variableMap(e) } : null;
              },
              setEnvironmentVariables: (values) =>
                setScriptVariables(env!.id, values),
              setRuntimeVariables: (values) =>
                set((s) => ({
                  runtimeVariables: { ...s.runtimeVariables, ...values },
                })),
            },
            tokens: tokenStore,
            keepVariables: (values) => keepVariables(sent, env?.id, values),
            cookies: () => get().cookieJar,
            keepCookies: (sources) =>
              set((s) => ({ cookieJar: storeCookies(s.cookieJar, sources) })),
            transport: async (request, options) => {
              await flushMockSyncs();
              const live = !!onStream && !!options?.main;
              const withFiles = await attachFileData(request);
              const plan = planMockRequest({
                url: request.url,
                method: request.method,
                settings: env?.mock,
                servers: get().mockServers,
                origin: window.location.origin,
              });
              const res = await fetch("/api/proxy", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  ...withFiles,
                  url: plan.url,
                  ...(live ? { live: true } : {}),
                  timeoutMs: request.timeoutMs ?? get().defaultTimeoutMs,
                }),
                signal,
              });
              // An error, or anything but a stream, is one JSON value.
              const result =
                live && res.headers?.get("content-type")?.includes("ndjson")
                  ? await readLiveResponse(res, onStream!, signal)
                  : ((await res.json()) as ProxyResult);
              if (!result.ok || !plan.mock) return { result };
              // A mock answers for the request's own URL.
              return {
                result: { ...result, mock: plan.mock },
                cookieUrl: request.url,
              };
            },
          },
        );
        // A cancel while a script's sendRequest waited comes back as a script
        // failure; it is a cancel like any other (#108). A cancelled stream
        // is still a response, so it is kept.
        if (!result.ok) signal?.throwIfAborted();
        return result;
      };

      const tokenStore: TokenStore = {
        get: (key) => get().oauthTokens[key],
        set: (key, token) =>
          set((s) => ({ oauthTokens: { ...s.oauthTokens, [key]: token } })),
      };

      /** How token endpoints and API specs are reached: through the proxy. */
      const proxyTransport =
        (signal?: AbortSignal) =>
        async (request: ProxyRequest): Promise<ProxyResult> => {
          const res = await fetch("/api/proxy", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...request,
              timeoutMs: get().defaultTimeoutMs,
            }),
            signal,
          });
          return (await res.json()) as ProxyResult;
        };

      /** A unary gRPC call: assertions apply, scripts and cookies don't. */
      const executeGrpc = async (
        sent: RequestDraft,
        env: Environment | undefined,
        extra: Record<string, string>,
        signal?: AbortSignal,
      ): Promise<ProxyResult> => {
        const variables = withDynamicVariables({
          ...layeredVariableMap(variableLayers(scope(sent, env))),
          ...get().runtimeVariables,
          ...extra,
        });
        let call: GrpcCall;
        try {
          call = grpcCall(sent, variables, get().defaultTimeoutMs);
          // As for HTTP, a token is fetched or refreshed when it's needed.
          if (sent.auth.type === "oauth2" && !hasAuthorization(call))
            call = withToken(
              call,
              await currentToken(
                resolveOAuth(sent.auth, variables),
                tokenStore,
                {
                  transport: proxyTransport(signal),
                  insecure: sent.skipTlsVerify,
                  timeoutMs: sent.timeoutMs,
                },
              ),
            );
        } catch (err) {
          return { ok: false, error: (err as Error).message, timeMs: 0 };
        }
        const res = await fetch("/api/grpc", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(call),
          signal,
        });
        const result = (await res.json()) as ProxyResult;
        if (!result.ok) return result;
        const captured = captureValues(sent.captures, result);
        if (captured.length) keepVariables(sent, env?.id, captured);
        const tests = runAssertions(sent.assertions ?? [], result, variables);
        return { ...result, ...(tests.length ? { tests } : {}) };
      };

      /** Apply `fn` to every open tab's draft, the active one included. */
      const mapTabDrafts = (
        s: AppState,
        fn: (d: RequestDraft) => RequestDraft,
      ): Pick<AppState, "draft" | "tabs"> => ({
        draft: fn(s.draft),
        tabs: s.tabs.map((t) => ({ ...t, draft: fn(t.draft) })),
      });

      const mapServer = (id: string, fn: (s: MockServer) => MockServer) => {
        set((s) => ({
          mockServers: s.mockServers.map((m) => (m.id === id ? fn(m) : m)),
        }));
        syncMockServer(id);
      };

      return {
        sidebarTab: "collections",
        setSidebarTab: (sidebarTab) => set({ sidebarTab }),
        shortcutOverrides: {},
        setShortcutOverrides: (shortcutOverrides) => set({ shortcutOverrides }),
        sidebarShown: true,
        setSidebarShown: (sidebarShown) => set({ sidebarShown }),
        sidebarDrawerOpen: false,
        setSidebarDrawerOpen: (sidebarDrawerOpen) => set({ sidebarDrawerOpen }),
        sidebarWidth: SIDEBAR_WIDTH.initial,
        setSidebarWidth: (px) =>
          set({ sidebarWidth: clampSize(px, SIDEBAR_WIDTH) }),
        sideBySide: false,
        setSideBySide: (sideBySide) => set({ sideBySide }),
        paneSplit: PANE_SPLIT.initial,
        setPaneSplit: (percent) =>
          set({ paneSplit: clampSize(percent, PANE_SPLIT) }),
        theme: "system",
        setTheme: (theme) => set({ theme }),
        snippetLanguage: "curl",
        setSnippetLanguage: (snippetLanguage) => set({ snippetLanguage }),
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
          const draftBaseline = draftSnapshot(draft);
          const id = uid();
          return {
            draft,
            draftBaseline,
            tabs: [{ id, draft, draftBaseline }],
            activeTabId: id,
          };
        })(),
        activateTab: activate,
        closeTab: (id) => {
          const tab = selectTabs(get()).find((t) => t.id === id);
          if (!tab) return;
          if (!isTabDirty(tab, get().collections)) return close(id);
          // Show the tab, then ask about its edits.
          activate(id);
          set({ pendingClose: id });
        },
        moveTab: (id, index) =>
          set((s) => {
            const tabs = s.tabs.filter((t) => t.id !== id);
            const tab = s.tabs.find((t) => t.id === id);
            if (!tab) return {};
            const at = Math.max(0, Math.min(index, tabs.length));
            return { tabs: [...tabs.slice(0, at), tab, ...tabs.slice(at)] };
          }),
        pendingClose: null,
        confirmClose: () => {
          const id = get().pendingClose;
          set({ pendingClose: null });
          if (id) close(id);
        },
        cancelClose: () => set({ pendingClose: null }),
        updateDraft: (patch) =>
          set((s) => ({ draft: { ...s.draft, ...patch } })),
        setUrl: (url) =>
          set((s) => ({
            draft: {
              ...s.draft,
              url,
              params: paramsFromUrl(url, s.draft.params),
              // A ws:// URL can only be a WebSocket.
              ...(isSocketUrl(url) ? { kind: "websocket" as const } : {}),
              ...(isGrpcUrl(url)
                ? {
                    kind: "grpc" as const,
                    method: "POST" as const,
                    grpc: s.draft.grpc ?? {
                      protoFile: "",
                      service: "",
                      method: "",
                      methodType: "unary" as const,
                    },
                  }
                : {}),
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
        replaceCollection: (collection) =>
          set((s) => {
            const collections = s.collections.map((c) =>
              c.id === collection.id ? collection : c,
            );
            const tabs = selectTabs(s).map((t) =>
              followSaved(t, s.collections, collections),
            );
            const active = tabs.find((t) => t.id === s.activeTabId);
            return {
              collections,
              tabs,
              ...(active
                ? { draft: active.draft, draftBaseline: active.draftBaseline }
                : {}),
            };
          }),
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
        setFolderVariables: (id, variables) =>
          set((s) => ({
            collections: updateNode(s.collections, id, (n) =>
              n.type === "folder"
                ? { ...n, variables: variables.length ? variables : undefined }
                : n,
            ),
          })),
        setFolderDocs: (id, docs) =>
          set((s) => ({
            collections: updateNode(s.collections, id, (n) =>
              n.type === "folder" ? { ...n, docs: docs || undefined } : n,
            ),
          })),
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
            ...mapTabDrafts(s, (d) => (d.savedId === id ? { ...d, name } : d)),
          })),
        deleteItem: (id) =>
          set((s) => {
            const collections = removeNode(s.collections, id);
            // Open tabs stay, but are no longer linked to a saved copy.
            return {
              collections,
              ...mapTabDrafts(s, (d) =>
                d.savedId && !findNode(collections, d.savedId)
                  ? { ...d, savedId: undefined }
                  : d,
              ),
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
        runtimeVariables: {},
        setFolderScripts: (id, scripts) =>
          set((s) => ({
            collections: updateNode(s.collections, id, (n) =>
              n.type === "folder" ? { ...n, scripts: tidyScripts(scripts) } : n,
            ),
          })),

        globals: [],
        setGlobals: (globals) => set({ globals }),

        restoreBackup: (backup) => {
          const s = get();
          const result = mergeBackup(
            {
              globals: s.globals,
              collections: s.collections,
              environments: s.environments,
              history: s.history,
              mockServers: s.mockServers,
            },
            backup,
            HISTORY_LIMIT,
          );
          set({
            globals: result.globals,
            collections: result.collections,
            environments: result.environments,
            history: result.history,
            mockServers: result.mockServers,
          });
          for (const m of result.addedMockServers) syncMockServer(m.id);
          return result.added;
        },

        saveExample: (name) => {
          const { result, draft } = get();
          if (!result?.ok) return;
          const example = exampleFromResponse(result, name);
          const add = (d: RequestDraft): RequestDraft => ({
            ...d,
            examples: [...(d.examples ?? []), example],
          });
          get().updateDraft({ examples: add(draft).examples });
          // The saved request gets it too, without the draft's other edits.
          const { savedId } = draft;
          if (savedId)
            set((s) => ({
              collections: updateNode(s.collections, savedId, (n) =>
                n.type === "request" ? { ...n, request: add(n.request) } : n,
              ),
            }));
        },
        deleteExample: (requestId, exampleId) => {
          const drop = (d: RequestDraft): RequestDraft => {
            const examples = d.examples?.filter((e) => e.id !== exampleId);
            return { ...d, examples: examples?.length ? examples : undefined };
          };
          set((s) => ({
            ...mapTabDrafts(s, (d) => (d.savedId === requestId ? drop(d) : d)),
            collections: updateNode(s.collections, requestId, (n) =>
              n.type === "request" ? { ...n, request: drop(n.request) } : n,
            ),
          }));
        },
        openExample: (requestId, exampleId) => {
          const node = findNode(get().collections, requestId);
          if (node?.type !== "request") return;
          const example = node.request.examples?.find(
            (e) => e.id === exampleId,
          );
          if (!example) return;
          requestOpen({ kind: "request", id: requestId });
          if (!get().sendingIds.includes(get().draft.id))
            set({ result: exampleResponse(example, node.request.url) });
        },
        createMockFromExamples: (folderId) => {
          const node = findNode(get().collections, folderId);
          if (node?.type !== "folder") return 0;
          const routes = routesFromExamples(node);
          if (!routes.length) return 0;
          const id = get().addMockServer(node.name);
          mapServer(id, (m) => ({ ...m, routes }));
          set({ sidebarTab: "mocks" });
          return routes.length;
        },

        setVariableFromResponse: (value) =>
          keepVariables(get().draft, get().activeEnvironmentId ?? undefined, [
            value,
          ]),

        appendResponseAssertion: (tabId, draftId, row) => {
          const s = get();
          if (s.activeTabId !== tabId || s.draft.id !== draftId) return false;
          s.updateDraft({ assertions: [...(s.draft.assertions ?? []), row] });
          return true;
        },

        compare: null,
        setCompare: (compare) => set({ compare }),
        compareWith: (id) => {
          const { history, draft, result } = get();
          const current = id === CURRENT_RESPONSE;
          const request = current
            ? draft
            : history.find((h) => h.id === id)?.request;
          if (!request) return;
          const other = previousEntry(
            history,
            request,
            current
              ? { savedAt: result?.ok ? result.savedAt : undefined }
              : { id },
          );
          set({ compare: { left: other?.id ?? "", right: id } });
        },

        history: [],
        openHistory: (id) => {
          const entry = get().history.find((h) => h.id === id);
          if (!entry) return;
          requestOpen({ kind: "history", id });
          void restoreResponse(entry, get().draft.id);
        },
        deleteHistory: (id) =>
          set((s) => ({ history: s.history.filter((h) => h.id !== id) })),
        clearHistory: () => set({ history: [] }),

        resolvedRequest: () => {
          const sent = withEffectiveAuth(get().draft, get().collections);
          const request = buildProxyRequest(
            sent,
            layeredVariableMap(
              variableLayers(
                scope(get().draft, selectActiveEnvironment(get())),
              ),
            ),
          );
          return sent.auth.type === "oauth2"
            ? withTokenHeader(request)
            : request;
        },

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
        graphqlSchemas: {},
        syncingId: null,
        syncWithSpec: (id) => set({ syncingId: id }),
        fetchDocument: (url, nodeId) =>
          fetchText(
            url,
            layeredVariableMap(
              variableLayers({
                globals: get().globals,
                collections: get().collections,
                environment: selectActiveEnvironment(get()),
                nodeId,
              }),
            ),
            proxyTransport(),
          ),
        folderAuthId: null,
        folderSettingsTab: "auth",
        editFolderAuth: (id) =>
          set({ folderAuthId: id, folderSettingsTab: "auth" }),
        editFolderVariables: (id) =>
          set({ folderAuthId: id, folderSettingsTab: "variables" }),
        editFolderDocs: (id) =>
          set({ folderAuthId: id, folderSettingsTab: "docs" }),
        cookieJar: [],
        setCookieJar: (jar) => set({ cookieJar: jar }),
        oauthTokens: {},
        getOAuthToken: async (config, signal, options = {}) => {
          // Before anything is awaited: a pop-up needs the click.
          const params =
            config.grant === "authorization_code"
              ? await signIn(config, signal)
              : grantParams(config);
          const token = await requestToken(config, params, {
            ...options,
            transport: proxyTransport(signal),
          });
          set((s) => ({
            oauthTokens: { ...s.oauthTokens, [tokenKey(config)]: token },
          }));
        },
        clearOAuthToken: (key) =>
          set((s) => {
            const oauthTokens = { ...s.oauthTokens };
            delete oauthTokens[key];
            return { oauthTokens };
          }),
        cookieManagerOpen: false,
        openCookieManager: (open) => set({ cookieManagerOpen: open }),
        socketVariables: (draft) =>
          withDynamicVariables(
            layeredVariableMap(
              variableLayers(scope(draft, selectActiveEnvironment(get()))),
            ),
          ),
        socketRequest: (draft) => {
          const sent = withEffectiveAuth(draft, get().collections);
          if (
            sent.auth.type === "digest" ||
            sent.auth.type === "awsv4" ||
            sent.auth.type === "oauth1" ||
            sent.auth.type === "ntlm"
          )
            throw new Error(
              "Digest, AWS, OAuth 1.0 and NTLM auth aren't supported for WebSocket connections.",
            );
          // The handshake is a GET, so it's built (and cookies matched) as one.
          const vars = get().socketVariables(sent);
          let built = buildProxyRequest({ ...sent, method: "GET" }, vars);
          if (sent.auth.type === "oauth2") {
            const key = tokenKey(resolveOAuth(sent.auth, vars));
            const token = get().oauthTokens[key];
            if (!token || isExpired(token))
              throw new Error(
                "Get an OAuth token on the Auth tab first, then connect.",
              );
            built = withTokenHeader(built, token);
          }
          const url = built.url.replace(/^ws(s?):/i, "http$1:");
          const request =
            sent.sendCookies === false
              ? { ...built, url }
              : withJarCookies({ ...built, url }, get().cookieJar);
          return {
            url: request.url,
            headers: request.headers,
            timeoutMs: request.timeoutMs ?? get().defaultTimeoutMs,
            ...(request.insecure ? { insecure: true } : {}),
          };
        },
        grpcRequest: (draft, needsToken) => {
          const sent = withEffectiveAuth(draft, get().collections);
          const vars = get().socketVariables(sent);
          const call = grpcCall(sent, vars, get().defaultTimeoutMs);
          if (sent.auth.type !== "oauth2" || hasAuthorization(call))
            return call;
          const token =
            get().oauthTokens[tokenKey(resolveOAuth(sent.auth, vars))];
          if (token && !isExpired(token)) return withToken(call, token);
          if (needsToken)
            throw new Error(
              "Get an OAuth token on the Auth tab first, then start.",
            );
          return call;
        },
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
          const finish = (result: ProxyResult) => {
            record(sent, result);
            set((s) => showResult(s, result));
          };
          /** Show the result in the tab that sent it, if it's still open. */
          const showResult = (s: AppState, result: ProxyResult) => ({
            ...(s.draft.id === sent.id ? { result } : {}),
            tabs: s.tabs.map((t) =>
              t.id !== s.activeTabId && t.draft.id === sent.id
                ? { ...t, result }
                : t,
            ),
          });
          const started = performance.now();
          const controller = new AbortController();
          inFlight.set(sent.id, controller);
          try {
            const result = await execute(
              sent,
              selectActiveEnvironment(get()),
              {},
              controller.signal,
              true,
              // An event stream is shown while it is still open (#92).
              (partial) => set((s) => showResult(s, partial)),
            );
            finish(result);
          } catch (err) {
            const timeMs = Math.round(performance.now() - started);
            if (controller.signal.aborted) {
              // Cancelled: show it, but don't add it to history.
              set((s) =>
                showResult(s, {
                  ok: false,
                  error: "Request cancelled",
                  timeMs,
                }),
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
        executeRequest: async (draft, options = {}) => {
          const s = get();
          const env =
            options.environmentId === undefined
              ? selectActiveEnvironment(s)
              : s.environments.find((e) => e.id === options.environmentId);
          const sent = withEffectiveAuth(structuredClone(draft), s.collections);
          let result: ProxyResult;
          try {
            result = await execute(
              sent,
              env,
              options.variables ?? {},
              options.signal,
            );
          } catch (err) {
            if (options.signal?.aborted) throw err;
            result = {
              ok: false,
              error:
                err instanceof FileError
                  ? err.message
                  : `Could not reach the local proxy: ${(err as Error).message}`,
              timeMs: 0,
            };
          }
          if (options.addToHistory) record(sent, result);
          return result;
        },
        fetchGraphqlSchema: async (draft) => {
          const env = selectActiveEnvironment(get());
          const key = schemaKey(draft, env?.id ?? null);
          const put = (state: SchemaState) =>
            set((s) => ({
              graphqlSchemas: { ...s.graphqlSchemas, [key]: state },
            }));
          const known = get().graphqlSchemas[key];
          if (known?.loading) return;
          put({ loading: true, schema: known?.schema });
          try {
            const { introspectionQuery, readSchema } =
              await import("@/lib/graphqlSchema");
            const sent = withEffectiveAuth(
              structuredClone(draft),
              get().collections,
            );
            const result = await execute(
              {
                ...sent,
                method: "POST",
                body: {
                  ...sent.body,
                  mode: "graphql",
                  graphql: {
                    query: introspectionQuery(),
                    variables: "",
                    operationName: "",
                  },
                },
                assertions: [],
              },
              env,
              {},
              undefined,
              // Scripts are for the request itself, not for reading about it.
              false,
            );
            if (!result.ok) throw new Error(result.error);
            if (result.truncated)
              throw new Error("The schema is too big to read.");
            put({ schema: readSchema(result.status, result.body) });
          } catch (err) {
            put({ schema: known?.schema, error: (err as Error).message });
          }
        },
        runnerTargetId: null,
        openRunner: (id) => set({ runnerTargetId: id }),
      };
    },
    {
      name: STORAGE_KEY,
      version: 3,
      storage: createJSONStorage(() => appStorage),
      partialize: (s) => ({
        shortcutOverrides: s.shortcutOverrides,
        sidebarShown: s.sidebarShown,
        sidebarWidth: s.sidebarWidth,
        sideBySide: s.sideBySide,
        paneSplit: s.paneSplit,
        theme: s.theme,
        snippetLanguage: s.snippetLanguage,
        defaultTimeoutMs: s.defaultTimeoutMs,
        draft: s.draft,
        draftBaseline: s.draftBaseline,
        // Open tabs are kept, without their responses.
        tabs: selectTabs(s).map(({ id, draft, draftBaseline }) => ({
          id,
          draft,
          draftBaseline,
        })),
        activeTabId: s.activeTabId,
        environments: s.environments,
        activeEnvironmentId: s.activeEnvironmentId,
        globals: s.globals,
        collections: s.collections,
        history: s.history,
        cookieJar: s.cookieJar,
        oauthTokens: s.oauthTokens,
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
      merge: (persisted, current) =>
        normalizeTabs({ ...current, ...(persisted as Partial<AppState>) }),
      // Rehydrated manually after mount to avoid SSR/client mismatches.
      skipHydration: true,
    },
  ),
);

// Drop the saved response of any entry that leaves history: deleted, cleared
// or pushed out by the limit.
useAppStore.subscribe((state, previous) => {
  if (state.history === previous.history) return;
  const kept = new Set(state.history.map((h) => h.id));
  const gone = previous.history.filter((h) => !kept.has(h.id));
  if (gone.length) void deleteResponses(gone.map((h) => h.id));
});
