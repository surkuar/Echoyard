"use client";

import { create } from "zustand";
import { createBackup, type Backup } from "@/lib/formats/backup";
import { findNode } from "@/lib/tree";
import type { CollectionFolder, Environment, RequestDraft } from "@/lib/types";
import {
  restoreCollections,
  restoreEnvironments,
} from "@/lib/workspace/secrets";
import {
  appStorage,
  draftSnapshot,
  selectTabs,
  type AppState,
  type RequestTab,
  useAppStore,
} from "./useAppStore";

/**
 * Keeps the browser and a workspace folder on the server (#51) the same.
 *
 * Changes made in the app are written to the folder, and changes made to the
 * folder (by an editor or a `git pull`) are loaded. When both changed, the
 * files win and what the browser had is set aside as a backup.
 */

/** Where the browser notes what it last saw in the folder. */
export const MARKER_KEY = "echoyard-workspace";
/** A backup of browser data that loading the folder replaced. */
export const SET_ASIDE_KEY = "echoyard-before-workspace";

const SAVE_DELAY_MS = 500;
export const POLL_MS = 3000;

interface WorkspaceState {
  /** The folder in use; null when data stays in the browser. */
  dir: string | null;
  /** Why the folder couldn't be read or written, if it couldn't. */
  error: string | null;
  /** Files that were skipped, and why. */
  warnings: string[];
  /** Set when browser data was replaced and kept as a backup. */
  setAside: Backup | null;
  dismissSetAside: () => void;
}

export const useWorkspaceStore = create<WorkspaceState>()((set) => ({
  dir: null,
  error: null,
  warnings: [],
  setAside: null,
  dismissSetAside: () => set({ setAside: null }),
}));

interface Loaded {
  enabled: boolean;
  dir: string;
  version: string;
  collections: CollectionFolder[];
  environments: Environment[];
  warnings: string[];
}

interface Marker {
  dir: string;
  version: string;
  hash: string;
}

/** FNV-1a: enough to tell whether the data changed since it was saved. */
function hashText(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++)
    h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return `${text.length}:${(h >>> 0).toString(16)}`;
}

const dataText = (s: AppState): string =>
  JSON.stringify({
    collections: s.collections,
    environments: s.environments,
  });

/**
 * A tab whose request has no unsaved edits follows the file; one with edits
 * keeps them. A request that is gone from the folder leaves its tab unsaved.
 */
function followFiles(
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

/** Put what the folder holds into the app. */
export function applyWorkspace(
  loaded: Pick<Loaded, "collections" | "environments">,
): void {
  useAppStore.setState((s) => {
    const collections = restoreCollections(loaded.collections, s.collections);
    const environments = restoreEnvironments(
      loaded.environments,
      s.environments,
    );
    const tabs = selectTabs(s).map((t) =>
      followFiles(t, s.collections, collections),
    );
    const active = tabs.find((t) => t.id === s.activeTabId);
    return {
      collections,
      environments,
      tabs,
      ...(active
        ? { draft: active.draft, draftBaseline: active.draftBaseline }
        : {}),
      activeEnvironmentId: environments.some(
        (e) => e.id === s.activeEnvironmentId,
      )
        ? s.activeEnvironmentId
        : null,
    };
  });
}

/** Why a request to the server failed. */
export async function readError(res: Response): Promise<string> {
  try {
    const body = (await res.json()) as { error?: string };
    if (body.error) return body.error;
  } catch {
    // fall through
  }
  return `HTTP ${res.status}`;
}

let syncNow: (() => Promise<void>) | undefined;

/** Exchange changes with the folder now instead of in a moment. */
export const syncWorkspace = async (): Promise<void> => syncNow?.();

/** Start syncing; call once the saved state is loaded. Returns a stop. */
export function startWorkspaceSync(
  storage: Pick<Storage, "getItem" | "setItem"> = localStorage,
): () => void {
  let stopped = false;
  let connected = false;
  let dir = "";
  let version = "";
  /** Hash of the data the folder and browser last agreed on. */
  let synced: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let queue: Promise<void> = Promise.resolve();

  const report = (patch: Partial<WorkspaceState>) => {
    if (!stopped) useWorkspaceStore.setState(patch);
  };

  /** One exchange with the server at a time. */
  const enqueue = (task: () => Promise<void>) => {
    queue = queue.then(async () => {
      if (stopped) return;
      try {
        await task();
      } catch (err) {
        report({
          error: `Couldn't reach the workspace folder: ${(err as Error).message}`,
        });
      }
    });
    return queue;
  };

  const localHash = () => hashText(dataText(useAppStore.getState()));

  const remember = () => {
    try {
      storage.setItem(
        MARKER_KEY,
        JSON.stringify({
          dir,
          version,
          hash: synced,
        } satisfies Partial<Marker>),
      );
    } catch {
      // Without the note, the next load only backs up more than it must.
    }
  };

  const marker = (): Marker | undefined => {
    try {
      return JSON.parse(storage.getItem(MARKER_KEY) ?? "null") ?? undefined;
    } catch {
      return undefined;
    }
  };

  /** Keep a copy of the browser's data before the folder's replaces it. */
  const setAside = () => {
    const s = useAppStore.getState();
    if (!s.collections.length && !s.environments.length) return;
    const backup = createBackup(
      {
        globals: [],
        collections: s.collections,
        environments: s.environments,
        history: [],
        mockServers: [],
      },
      new Date(),
      { includeSecrets: true },
    );
    // If it can't be kept, this throws and nothing is replaced.
    storage.setItem(SET_ASIDE_KEY, JSON.stringify(backup));
    report({ setAside: backup });
  };

  const load = (loaded: Loaded) => {
    if (localHash() !== synced) setAside();
    applyWorkspace(loaded);
    version = loaded.version;
    synced = localHash();
    appStorage.flush();
    remember();
    report({ error: null, warnings: loaded.warnings });
  };

  const fetchWorkspace = async (): Promise<Loaded> => {
    const res = await fetch("/api/workspace", { cache: "no-store" });
    if (!res.ok) throw new Error(await readError(res));
    return (await res.json()) as Loaded;
  };

  const reload = async () => load(await fetchWorkspace());

  const save = async () => {
    const s = useAppStore.getState();
    const text = dataText(s);
    const hash = hashText(text);
    if (hash === synced) return;
    const res = await fetch("/api/workspace", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseVersion: version,
        collections: s.collections,
        environments: s.environments,
      }),
    });
    // The files changed first, so they win.
    if (res.status === 409) return reload();
    if (!res.ok) {
      report({
        error: `Changes weren't saved to the workspace folder: ${await readError(res)}`,
      });
      return;
    }
    const saved = (await res.json()) as {
      version: string;
      warnings: string[];
    };
    version = saved.version;
    synced = hash;
    remember();
    report({ error: null, warnings: saved.warnings });
  };

  const connect = async () => {
    if (connected) return;
    const loaded = await fetchWorkspace();
    if (!loaded.enabled) {
      stop();
      return;
    }
    dir = loaded.dir;
    const before = marker();
    const known = before?.dir === dir ? before : undefined;
    synced = known?.hash;
    report({ dir, error: null, warnings: loaded.warnings });
    const unsaved = known && localHash() !== known.hash;
    const empty = !loaded.collections.length && !loaded.environments.length;
    if ((!known && empty) || (unsaved && known.version === loaded.version)) {
      // Nothing in the folder yet, or changes that didn't reach it last time.
      version = loaded.version;
      synced = undefined;
      await save();
    } else load(loaded);
    connected = true;
  };

  const check = () =>
    enqueue(async () => {
      if (!connected) return connect();
      const res = await fetch("/api/workspace/version", { cache: "no-store" });
      if (!res.ok) throw new Error(await readError(res));
      const current = ((await res.json()) as { version: string | null })
        .version;
      if (current === null) return;
      if (current === version) {
        // Retry what a failed save left behind.
        if (localHash() !== synced) await save();
        else report({ error: null });
      } else if (localHash() !== synced) await save();
      else await reload();
    });

  const unsubscribe = useAppStore.subscribe((s, previous) => {
    if (
      s.collections === previous.collections &&
      s.environments === previous.environments
    )
      return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (connected) void enqueue(save);
    }, SAVE_DELAY_MS);
  });

  const onVisible = () => {
    if (document.visibilityState === "visible") void check();
  };
  const poll = setInterval(() => {
    if (document.visibilityState === "visible") void check();
  }, POLL_MS);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("focus", onVisible);

  const now = () => {
    clearTimeout(timer);
    return check();
  };
  syncNow = now;

  function stop() {
    stopped = true;
    if (syncNow === now) syncNow = undefined;
    clearTimeout(timer);
    clearInterval(poll);
    unsubscribe();
    document.removeEventListener("visibilitychange", onVisible);
    window.removeEventListener("focus", onVisible);
  }

  void enqueue(connect);
  return stop;
}
