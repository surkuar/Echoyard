/**
 * Responses of the requests in History (#31). They live in IndexedDB, keyed
 * by history entry id, so they don't use up the localStorage quota. Nothing
 * here throws: without IndexedDB, responses are kept in memory until reload.
 */
import type { ProxyResponse } from "./types";

/** Bodies longer than this (in characters) are cut before being saved. */
export const SAVED_BODY_LIMIT = 1024 * 1024;

const DB_NAME = "echoyard";
const STORE = "responses";

/** What gets saved for `response`: the same, with a huge body cut down. */
export function toSavedResponse(response: ProxyResponse): ProxyResponse {
  const small = response.body.length <= SAVED_BODY_LIMIT;
  if (small && !response.stream?.events) return response;
  const saved = { ...response };
  // Parsed events repeat the body; the event log parses it again when shown.
  if (saved.stream?.events) {
    saved.stream = { ...saved.stream };
    delete saved.stream.events;
  }
  if (small) return saved;
  // The raw bytes would be cut too, so a saved file couldn't match them.
  delete saved.rawBody;
  return {
    ...saved,
    // Part of a binary file is no use, so leave all of it out.
    body:
      saved.bodyEncoding === "base64"
        ? ""
        : saved.body.slice(0, SAVED_BODY_LIMIT),
    cutForHistory: true,
  };
}

const memory = new Map<string, ProxyResponse>();
let database: Promise<IDBDatabase | null> | null = null;

function openDatabase(): Promise<IDBDatabase | null> {
  database ??= new Promise((resolve) => {
    try {
      const open = indexedDB.open(DB_NAME, 1);
      open.onupgradeneeded = () => open.result.createObjectStore(STORE);
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return database;
}

/** Run `work` in one transaction. Resolves to undefined if it fails. */
async function transact<T>(
  mode: IDBTransactionMode,
  work: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | undefined> {
  const db = await openDatabase();
  if (!db) return undefined;
  return new Promise((resolve) => {
    try {
      const transaction = db.transaction(STORE, mode);
      const request = work(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => resolve(undefined);
    } catch {
      resolve(undefined);
    }
  });
}

export async function saveResponse(
  id: string,
  response: ProxyResponse,
): Promise<void> {
  const saved = toSavedResponse(response);
  if (!(await openDatabase())) {
    memory.set(id, saved);
    return;
  }
  await transact("readwrite", (store) => store.put(saved, id));
}

export async function loadResponse(
  id: string,
): Promise<ProxyResponse | undefined> {
  if (!(await openDatabase())) return memory.get(id);
  return transact<ProxyResponse | undefined>("readonly", (store) =>
    store.get(id),
  );
}

export async function deleteResponses(ids: string[]): Promise<void> {
  for (const id of ids) memory.delete(id);
  if (!ids.length) return;
  await transact("readwrite", (store) => {
    for (const id of ids.slice(0, -1)) store.delete(id);
    return store.delete(ids[ids.length - 1]);
  });
}

/** Delete saved responses whose history entry no longer exists. */
export async function pruneResponses(keep: string[]): Promise<void> {
  const wanted = new Set(keep);
  const stored =
    (await transact("readonly", (store) => store.getAllKeys())) ?? [];
  await deleteResponses(
    [...memory.keys(), ...stored.map(String)].filter((id) => !wanted.has(id)),
  );
}
