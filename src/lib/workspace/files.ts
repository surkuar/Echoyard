import { createHash } from "node:crypto";
import {
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rmdir,
  unlink,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import type {
  CollectionFolder,
  CollectionNode,
  Environment,
  RequestDraft,
} from "../types";
import {
  environmentFromContent,
  environmentToContent,
  folderFromContent,
  folderToContent,
  type FileContent,
  isObj,
  isRequestDoc,
  readContent,
  requestFromContent,
  requestSection,
  requestToContent,
  unsupportedAuth,
  unsupportedScripts,
  writeContent,
} from "./format";
import { assignNames, safeName } from "./names";

/**
 * The workspace folder on disk (#51):
 *
 *   collections/<collection>/opencollection.yml
 *   collections/<collection>/<folder>/folder.yml
 *   collections/<collection>/<folder>/<request>.yml
 *   environments/<environment>.yml
 *
 * Only files Echoyard could read are ever changed or removed; anything else in
 * the folder is left alone, and symbolic links are not followed.
 */

export interface WorkspaceData {
  collections: CollectionFolder[];
  environments: Environment[];
}

export interface Workspace extends WorkspaceData {
  /** Changes whenever any .yml file does. */
  version: string;
  /** Files that couldn't be read, and why. */
  warnings: string[];
  /** How many of them should have held something but couldn't be read. */
  broken: number;
}

/** Where the workspace is, or undefined to keep data in the browser. */
export function workspaceDir(): string | undefined {
  const dir = process.env.ECHOYARD_WORKSPACE_DIR;
  return dir ? path.resolve(/* turbopackIgnore: true */ dir) : undefined;
}

const COLLECTIONS = "collections";
const ENVIRONMENTS = "environments";
const COLLECTION_FILE = "opencollection.yml";
const FOLDER_FILE = "folder.yml";
const MAX_DEPTH = 32;
const MAX_FILE_BYTES = 5 * 1024 * 1024;

interface Entry {
  name: string;
  kind: "file" | "dir" | "link";
}

/** A .yml file Echoyard read, or is able to replace. */
interface Stored extends FileContent {
  /** Path from the workspace root, with forward slashes. */
  rel: string;
  text: string;
}

interface RawRequest {
  file: Stored;
  name: string;
}

interface RawFolder {
  rel: string;
  name: string;
  file?: Stored;
  folders: RawFolder[];
  requests: RawRequest[];
}

interface Scan {
  workspace: Workspace;
  /** Each collection, folder, request and environment's file, by id. */
  files: Map<string, Stored>;
  /** Each collection's and folder's directory, by id. */
  dirs: Map<string, string>;
  /** Ids in the order shown: by folder id, "" for collections. */
  order: Map<string, string[]>;
  seqs: Map<string, number>;
  listing: Map<string, Entry[]>;
  /** The files that may be replaced or removed. */
  owned: Map<string, string>;
}

/** `rel` inside the workspace, which the build mustn't try to bundle. */
const inside = (root: string, rel: string) =>
  path.join(/* turbopackIgnore: true */ root, rel);

const join = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);

const parentOf = (rel: string) => rel.slice(0, rel.lastIndexOf("/"));
const baseOf = (rel: string) => rel.slice(rel.lastIndexOf("/") + 1);
const stem = (name: string) => name.replace(/\.yml$/i, "");

const derivedId = (rel: string) =>
  `ws-${createHash("sha1").update(rel).digest("hex").slice(0, 20)}`;

async function scan(root: string): Promise<Scan> {
  const warnings: string[] = [];
  const listing = new Map<string, Entry[]>();
  const owned = new Map<string, string>();
  const hash = createHash("sha256");
  let broken = 0;

  const entries = async (rel: string): Promise<Entry[]> => {
    let found;
    try {
      found = await readdir(inside(root, rel), { withFileTypes: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === "ENOENT" || code === "ENOTDIR") return [];
      throw err;
    }
    const list = found
      .map((e): Entry => ({
        name: e.name,
        kind: e.isSymbolicLink() ? "link" : e.isDirectory() ? "dir" : "file",
      }))
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    listing.set(rel, list);
    for (const e of list)
      if (e.kind === "link")
        warnings.push(`${join(rel, e.name)} is a link, so it was skipped.`);
    return list;
  };

  /** Read and parse one file; a warning and undefined when it can't be. */
  const read = async (rel: string): Promise<Stored | undefined> => {
    const full = inside(root, rel);
    try {
      if ((await lstat(full)).size > MAX_FILE_BYTES)
        throw new Error("It is larger than 5 MB.");
      const text = await readFile(full, "utf8");
      hash.update(`${rel}\0${text}\0`);
      return { rel, text, ...readContent(text) };
    } catch (err) {
      const why = (err as Error).message.split("\n")[0];
      hash.update(`${rel}\0unreadable\0${why}\0`);
      broken++;
      warnings.push(`${rel} couldn't be read: ${why}`);
      return undefined;
    }
  };

  const walk = async (
    rel: string,
    depth: number,
  ): Promise<RawFolder | undefined> => {
    const own = depth === 1 ? COLLECTION_FILE : FOLDER_FILE;
    const folder: RawFolder = {
      rel,
      name: baseOf(rel),
      folders: [],
      requests: [],
    };
    let hasOwnFile = false;
    for (const entry of await entries(rel)) {
      const child = join(rel, entry.name);
      if (entry.kind === "dir" && depth < MAX_DEPTH) {
        const sub = await walk(child, depth + 1);
        if (sub) folder.folders.push(sub);
        continue;
      }
      if (entry.kind !== "file" || !entry.name.endsWith(".yml")) continue;
      if (entry.name === own) hasOwnFile = true;
      const file = await read(child);
      if (!file) continue;
      if (entry.name === own) {
        folder.file = file;
        continue;
      }
      if (entry.name === FOLDER_FILE || entry.name === COLLECTION_FILE)
        continue;
      const type = isObj(file.doc.info) ? file.doc.info.type : undefined;
      if (!isRequestDoc(file.doc)) {
        if (typeof type === "string")
          warnings.push(
            `${child} is a "${type}" request, which workspaces don't support yet.`,
          );
        continue;
      }
      folder.requests.push({ file, name: stem(entry.name) });
    }
    return hasOwnFile || folder.folders.length || folder.requests.length
      ? folder
      : undefined;
  };

  const roots: RawFolder[] = [];
  for (const entry of await entries(COLLECTIONS)) {
    if (entry.kind !== "dir") continue;
    const folder = await walk(join(COLLECTIONS, entry.name), 1);
    if (folder) roots.push(folder);
  }
  const environmentFiles: Stored[] = [];
  for (const entry of await entries(ENVIRONMENTS)) {
    if (entry.kind !== "file" || !entry.name.endsWith(".yml")) continue;
    const file = await read(join(ENVIRONMENTS, entry.name));
    if (!file) continue;
    if (typeof file.doc.name === "string") environmentFiles.push(file);
  }

  // Ids come from the files; a copied or new file gets one from its path.
  const claims: { rel: string; file?: Stored }[] = [];
  const collect = (f: RawFolder) => {
    claims.push({ rel: f.rel, file: f.file });
    for (const r of f.requests) claims.push({ rel: r.file.rel, file: r.file });
    f.folders.forEach(collect);
  };
  roots.forEach(collect);
  for (const file of environmentFiles) claims.push({ rel: file.rel, file });
  // The shorter path is taken for the original of a copy.
  claims.sort(
    (a, b) => a.rel.length - b.rel.length || (a.rel < b.rel ? -1 : 1),
  );
  const ids = new Map<string, string>();
  const used = new Set<string>();
  for (const { rel, file } of claims) {
    const wanted = file?.meta.id;
    const id =
      typeof wanted === "string" && wanted && !used.has(wanted)
        ? wanted
        : derivedId(rel);
    used.add(id);
    ids.set(rel, id);
  }

  const files = new Map<string, Stored>();
  const dirs = new Map<string, string>();
  const order = new Map<string, string[]>();
  const seqs = new Map<string, number>();

  const keep = (id: string, file: Stored) => {
    files.set(id, file);
    owned.set(file.rel, file.text);
  };

  interface Sortable<T> {
    id: string;
    name: string;
    seq?: number;
    value: T;
  }
  const sorted = <T>(parent: string, items: Sortable<T>[]): T[] => {
    items.sort(
      (a, b) =>
        (a.seq ?? Infinity) - (b.seq ?? Infinity) ||
        a.name.localeCompare(b.name),
    );
    order.set(
      parent,
      items.map((i) => i.id),
    );
    for (const i of items) if (i.seq !== undefined) seqs.set(i.id, i.seq);
    return items.map((i) => i.value);
  };
  const number = (v: unknown) => (typeof v === "number" ? v : undefined);
  const warnAuth = (rel: string, auth: unknown) => {
    const type = unsupportedAuth(auth);
    if (type)
      warnings.push(
        `${rel} uses ${type} auth, which Echoyard doesn't support; it is left in the file.`,
      );
  };
  const section = (v: unknown) => (isObj(v) ? v : {});
  const warnScripts = (rel: string, scripts: unknown) => {
    const types = unsupportedScripts(scripts);
    if (types.length)
      warnings.push(
        `${rel} has ${[...new Set(types)].join(" and ")} scripts, which Echoyard doesn't run; they are left in the file.`,
      );
  };

  const buildFolder = (
    raw: RawFolder,
    depth: number,
  ): Sortable<CollectionFolder> => {
    const id = ids.get(raw.rel)!;
    dirs.set(id, raw.rel);
    const content: FileContent = raw.file ?? { meta: {}, doc: {} };
    if (raw.file) {
      keep(id, raw.file);
      warnAuth(raw.file.rel, section(raw.file.doc.request).auth);
      warnScripts(raw.file.rel, section(raw.file.doc.request).scripts);
    }
    const settings = folderFromContent(id, content, raw.name);
    const children: Sortable<CollectionNode>[] = raw.folders.map((f) =>
      buildFolder(f, depth + 1),
    );
    for (const r of raw.requests) {
      const rid = ids.get(r.file.rel)!;
      let request: RequestDraft;
      try {
        request = requestFromContent(rid, r.file, r.name);
      } catch (err) {
        broken++;
        warnings.push(
          `${r.file.rel} couldn't be read: ${(err as Error).message}`,
        );
        continue;
      }
      keep(rid, r.file);
      warnAuth(r.file.rel, requestSection(r.file.doc).auth);
      warnScripts(r.file.rel, section(r.file.doc.runtime).scripts);
      children.push({
        id: rid,
        name: request.name,
        seq: number(section(r.file.doc.info).seq),
        value: { id: rid, type: "request", request },
      });
    }
    return {
      id,
      name: settings.name,
      seq: number(
        depth === 1 ? content.meta.seq : section(content.doc.info).seq,
      ),
      value: {
        id,
        type: "folder",
        ...settings,
        children: sorted(id, children),
      },
    };
  };

  const collections = sorted(
    "",
    roots.map((r) => buildFolder(r, 1)),
  );
  const environments = sorted(
    ENVIRONMENTS,
    environmentFiles.map((file): Sortable<Environment> => {
      const id = ids.get(file.rel)!;
      keep(id, file);
      const env = environmentFromContent(id, file, stem(baseOf(file.rel)));
      return { id, name: env.name, seq: number(file.meta.seq), value: env };
    }),
  );

  return {
    workspace: {
      collections,
      environments,
      warnings,
      broken,
      version: hash.digest("hex").slice(0, 32),
    },
    files,
    dirs,
    order,
    seqs,
    listing,
    owned,
  };
}

export const readWorkspace = async (root: string): Promise<Workspace> =>
  (await scan(root)).workspace;

/**
 * The seq to write for each item of a list. Numbers already in the files are
 * kept while they give the right order, so adding one item changes one file.
 */
function sequence(
  previous: Scan,
  parent: string,
  ids: string[],
): (number | undefined)[] {
  if (isDeepStrictEqual(previous.order.get(parent) ?? [], ids))
    return ids.map((id) => previous.seqs.get(id));
  let last = 0;
  return ids.map((id) => {
    const seq = previous.seqs.get(id);
    last = seq !== undefined && seq > last ? seq : Math.floor(last) + 1;
    return last;
  });
}

/** What every file should hold for `data`, by path. */
function plan(previous: Scan, data: WorkspaceData): Map<string, string> {
  const out = new Map<string, string>();

  /** Names in `dir` that something Echoyard mustn't replace already has. */
  const blocked = (dir: string) => {
    const names = new Set(
      (previous.listing.get(dir) ?? [])
        .filter(
          (e) =>
            e.kind === "link" ||
            (e.kind === "file" && !previous.owned.has(join(dir, e.name))),
        )
        .map((e) => e.name.toLowerCase()),
    );
    return (name: string) => names.has(name.toLowerCase());
  };

  /**
   * Write `next` to `rel`. A file that already says the same is kept as it
   * is, with its comments and layout.
   */
  const emit = (
    rel: string,
    id: string,
    next: FileContent,
    asWritten: (old: Stored) => FileContent,
  ) => {
    const old = previous.files.get(id);
    const unchanged =
      old &&
      (old.rel === rel || old.meta.id === id) &&
      isDeepStrictEqual(asWritten(old), next);
    out.set(rel, unchanged ? old.text : writeContent(next));
  };

  /** The name the item's file or folder says it has. */
  const nameInFile = (id: string) => {
    const doc = previous.files.get(id)?.doc;
    const info = doc && isObj(doc.info) ? doc.info : doc;
    return info?.name;
  };

  /**
   * Where each item of `dir` goes; `ext` is "" for folders. An item that
   * wasn't renamed keeps its file name, whoever chose it.
   */
  const place = (
    dir: string,
    items: { id: string; name: string }[],
    ext: "" | ".yml",
    reserved: string[] = [],
  ) => {
    const taken = blocked(dir);
    const current = (id: string) => {
      const rel = ext ? previous.files.get(id)?.rel : previous.dirs.get(id);
      return rel && parentOf(rel) === dir ? stem(baseOf(rel)) : undefined;
    };
    return assignNames(
      items.map((i) => ({
        base: safeName(i.name),
        current: current(i.id),
        keep: nameInFile(i.id) === i.name,
      })),
      (name) => reserved.includes(name.toLowerCase()) || taken(`${name}${ext}`),
    ).map((name) => join(dir, `${name}${ext}`));
  };

  const writeFolder = (
    folder: CollectionFolder,
    dir: string,
    kind: "collection" | "folder",
    seq: number | undefined,
  ) => {
    const own = kind === "collection" ? COLLECTION_FILE : FOLDER_FILE;
    if (!blocked(dir)(own)) {
      emit(
        join(dir, own),
        folder.id,
        folderToContent(
          folder.id,
          folder,
          kind,
          seq,
          previous.files.get(folder.id)?.doc,
        ),
        (old) =>
          folderToContent(
            folder.id,
            folderFromContent(folder.id, old, baseOf(parentOf(old.rel))),
            kind,
            previous.seqs.get(folder.id),
            old.doc,
          ),
      );
    }
    const folders = folder.children.filter((c) => c.type === "folder");
    const requests = folder.children.filter((c) => c.type === "request");
    const seqs = sequence(
      previous,
      folder.id,
      folder.children.map((c) => c.id),
    );
    const seqOf = (node: CollectionNode) => seqs[folder.children.indexOf(node)];

    const dirs = place(dir, folders, "");
    folders.forEach((child, i) =>
      writeFolder(child, dirs[i], "folder", seqOf(child)),
    );
    const paths = place(
      dir,
      requests.map((r) => ({ id: r.id, name: r.request.name })),
      ".yml",
      [stem(FOLDER_FILE), stem(COLLECTION_FILE)],
    );
    requests.forEach((node, i) => {
      emit(
        paths[i],
        node.id,
        requestToContent(
          node.id,
          node.request,
          seqOf(node),
          previous.files.get(node.id)?.doc,
        ),
        (old) =>
          requestToContent(
            node.id,
            requestFromContent(node.id, old, stem(baseOf(old.rel))),
            previous.seqs.get(node.id),
            old.doc,
          ),
      );
    });
  };

  const roots = place(COLLECTIONS, data.collections, "");
  const rootSeqs = sequence(
    previous,
    "",
    data.collections.map((c) => c.id),
  );
  data.collections.forEach((c, i) =>
    writeFolder(c, roots[i], "collection", rootSeqs[i]),
  );

  const envPaths = place(ENVIRONMENTS, data.environments, ".yml");
  const envSeqs = sequence(
    previous,
    ENVIRONMENTS,
    data.environments.map((e) => e.id),
  );
  data.environments.forEach((env, i) => {
    emit(
      envPaths[i],
      env.id,
      environmentToContent(env, envSeqs[i], previous.files.get(env.id)?.doc),
      (old) =>
        environmentToContent(
          environmentFromContent(env.id, old, stem(baseOf(old.rel))),
          previous.seqs.get(env.id),
          old.doc,
        ),
    );
  });
  return out;
}

async function apply(
  root: string,
  previous: Scan,
  files: Map<string, string>,
): Promise<void> {
  for (const top of [COLLECTIONS, ENVIRONMENTS]) {
    const link = await lstat(inside(root, top))
      .then((s) => s.isSymbolicLink())
      .catch(() => false);
    if (link)
      throw new Error(`${top} is a link, and Echoyard won't write through it.`);
  }
  for (const [rel, text] of files) {
    if (previous.owned.get(rel) === text) continue;
    const full = inside(root, rel);
    await mkdir(path.dirname(full), { recursive: true });
    const tmp = `${full}.${process.pid}.tmp`;
    await writeFile(tmp, text);
    await rename(tmp, full);
  }

  // Ignoring case: on Windows and macOS two spellings are one file.
  const kept = new Set([...files.keys()].map((rel) => rel.toLowerCase()));
  const emptied = new Set<string>();
  for (const rel of previous.owned.keys()) {
    if (kept.has(rel.toLowerCase())) continue;
    await unlink(inside(root, rel)).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err;
    });
    emptied.add(parentOf(rel));
  }
  for (let dir of [...emptied].sort((a, b) => b.length - a.length)) {
    // Up to, not including, collections/ and environments/.
    while (dir.includes("/")) {
      try {
        await rmdir(inside(root, dir));
      } catch {
        break;
      }
      dir = parentOf(dir);
    }
  }
}

/** One write at a time, so a version check holds until the write is done. */
let queue: Promise<unknown> = Promise.resolve();

/** Run something that needs the files to itself, after any write. */
export function exclusive<T>(run: () => Promise<T>): Promise<T> {
  const result = queue.then(run);
  queue = result.catch(() => {});
  return result;
}

/**
 * Make the folder match `data`. Returns undefined, writing nothing, when the
 * files changed since `baseVersion` was read: the files win.
 */
export function writeWorkspace(
  root: string,
  data: WorkspaceData,
  baseVersion: string,
): Promise<{ version: string; warnings: string[] } | undefined> {
  return exclusive(async () => {
    const previous = await scan(root);
    if (previous.workspace.version !== baseVersion) return undefined;
    await apply(root, previous, plan(previous, data));
    const { version, warnings } = await readWorkspace(root);
    return { version, warnings };
  });
}
