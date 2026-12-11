import { uniqueSlug } from "../mock";
import { cloneWithNewIds } from "../tree";
import type {
  CollectionFolder,
  CollectionNode,
  Environment,
  HistoryEntry,
  MockServer,
} from "../types";
import { uid } from "../utils";
import { withoutSecretValues } from "../variables";

/**
 * A full Echoyard backup: collections, environments, history and mock servers
 * in one versioned JSON file. Restoring adds to what's there and never
 * replaces anything.
 */

export const BACKUP_VERSION = 1;

export interface BackupData {
  collections: CollectionFolder[];
  environments: Environment[];
  history: HistoryEntry[];
  mockServers: MockServer[];
}

export interface Backup {
  app: "echoyard";
  kind: "backup";
  version: number;
  exportedAt: string;
  data: BackupData;
}

/**
 * Secret variable values are blanked unless `includeSecrets` is set, so a
 * backup can be shared without leaking tokens.
 */
export function createBackup(
  data: BackupData,
  now = new Date(),
  { includeSecrets = false }: { includeSecrets?: boolean } = {},
): Backup {
  return {
    app: "echoyard",
    kind: "backup",
    version: BACKUP_VERSION,
    exportedAt: now.toISOString(),
    data: structuredClone({
      collections: data.collections,
      environments: includeSecrets
        ? data.environments
        : data.environments.map(withoutSecretValues),
      history: data.history,
      mockServers: data.mockServers,
    }),
  };
}

/** e.g. echoyard-backup-2026-12-10.json */
export const backupFilename = (now = new Date()) =>
  `echoyard-backup-${now.toISOString().slice(0, 10)}.json`;

export function isBackup(json: unknown): boolean {
  const d = json as Partial<Backup> | null;
  return (
    !!d && typeof d === "object" && d.app === "echoyard" && d.kind === "backup"
  );
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

const isRequest = (r: unknown) =>
  isObj(r) &&
  typeof r.method === "string" &&
  typeof r.url === "string" &&
  Array.isArray(r.headers) &&
  Array.isArray(r.params) &&
  isObj(r.auth) &&
  isObj(r.body);

function isNode(n: unknown): n is CollectionNode {
  if (!isObj(n) || typeof n.id !== "string") return false;
  if (n.type === "request") return isRequest(n.request);
  return (
    n.type === "folder" &&
    typeof n.name === "string" &&
    Array.isArray(n.children) &&
    n.children.every(isNode)
  );
}

const isEnvironment = (e: unknown): e is Environment =>
  isObj(e) && typeof e.name === "string" && Array.isArray(e.variables);

const isHistory = (h: unknown): h is HistoryEntry =>
  isObj(h) && typeof h.sentAt === "string" && isRequest(h.request);

const isMockServer = (m: unknown): m is MockServer =>
  isObj(m) &&
  typeof m.name === "string" &&
  Array.isArray(m.routes) &&
  m.routes.every((r) => isObj(r) && typeof r.path === "string");

export interface ParsedBackup {
  backup: Backup;
  warnings: string[];
}

/** Check a backup file. Throws for files that aren't one; drops bad items. */
export function parseBackup(json: unknown): ParsedBackup {
  if (!isBackup(json)) throw new Error("This isn't an Echoyard backup.");
  const d = json as Backup;
  if (typeof d.version !== "number" || d.version < 1)
    throw new Error("This backup has no valid version number.");
  if (d.version > BACKUP_VERSION)
    throw new Error(
      `This backup was made by a newer version of Echoyard (backup version ${d.version}). Update Echoyard to restore it.`,
    );
  if (!isObj(d.data)) throw new Error("This backup has no data in it.");
  const warnings: string[] = [];
  const keep = <T>(
    list: unknown,
    ok: (x: unknown) => x is T,
    what: string,
  ): T[] => {
    const all = Array.isArray(list) ? list : [];
    const good = all.filter(ok);
    if (good.length < all.length)
      warnings.push(
        `${all.length - good.length} ${what} couldn't be read and were skipped.`,
      );
    return good;
  };
  return {
    backup: {
      app: "echoyard",
      kind: "backup",
      version: d.version,
      exportedAt: typeof d.exportedAt === "string" ? d.exportedAt : "",
      data: {
        collections: keep(
          d.data.collections,
          (c): c is CollectionFolder => isNode(c) && c.type === "folder",
          "collection(s)",
        ),
        environments: keep(
          d.data.environments,
          isEnvironment,
          "environment(s)",
        ),
        history: keep(d.data.history, isHistory, "history entries"),
        mockServers: keep(d.data.mockServers, isMockServer, "mock server(s)"),
      },
    },
    warnings,
  };
}

/** How many requests and folders (the collection itself included) it holds. */
export function countNodes(nodes: CollectionNode[]): {
  requests: number;
  folders: number;
} {
  let requests = 0;
  let folders = 0;
  const walk = (list: CollectionNode[]) => {
    for (const n of list) {
      if (n.type === "request") requests++;
      else {
        folders++;
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return { requests, folders };
}

const uniqueName = (name: string, taken: Set<string>) => {
  const base = name || "Restored";
  let unique = base;
  for (let n = 2; taken.has(unique); n++) unique = `${base} (${n})`;
  taken.add(unique);
  return unique;
};

export interface RestoreResult extends BackupData {
  /** Mock servers that were added (to save to the mock API). */
  addedMockServers: MockServer[];
  added: {
    collections: number;
    environments: number;
    history: number;
    mockServers: number;
  };
}

/**
 * Add a backup's contents to the current data. Everything restored gets new
 * ids (so nothing existing is replaced), environments and mock servers get
 * unique names and slugs, and history entries already present are skipped.
 */
export function mergeBackup(
  current: BackupData,
  backup: Backup,
  historyLimit: number,
): RestoreResult {
  const data = structuredClone(backup.data);

  const takenSlugs = current.mockServers.map((m) => m.slug);
  const serverIds = new Map<string, string>();
  const addedMockServers = data.mockServers.map((m): MockServer => {
    const id = uid();
    serverIds.set(m.id, id);
    const slug = uniqueSlug(m.slug || m.name, takenSlugs);
    takenSlugs.push(slug);
    return {
      ...m,
      id,
      slug,
      routes: m.routes.map((r) => ({ ...r, id: uid() })),
    };
  });

  const envNames = new Set(current.environments.map((e) => e.name));
  const environments = data.environments.map((e): Environment => ({
    ...e,
    id: uid(),
    name: uniqueName(e.name, envNames),
    variables: e.variables.map((v) => ({ ...v, id: uid() })),
    ...(e.mock
      ? {
          mock: {
            ...e.mock,
            serverId: e.mock.serverId
              ? (serverIds.get(e.mock.serverId) ?? null)
              : null,
          },
        }
      : {}),
  }));

  const collections = data.collections.map((c) => cloneWithNewIds(c, uid));

  const seen = new Set(current.history.map((h) => h.id));
  const newHistory = data.history.filter((h) => !seen.has(h.id));
  const history = [...current.history, ...newHistory]
    .sort((a, b) => b.sentAt.localeCompare(a.sentAt))
    .slice(0, historyLimit);
  const keptNew = newHistory.filter((h) => history.includes(h)).length;

  return {
    collections: [...current.collections, ...collections],
    environments: [...current.environments, ...environments],
    history,
    mockServers: [...current.mockServers, ...addedMockServers],
    addedMockServers,
    added: {
      collections: collections.length,
      environments: environments.length,
      history: keptNew,
      mockServers: addedMockServers.length,
    },
  };
}
