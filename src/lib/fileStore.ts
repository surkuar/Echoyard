import type { FileRef, ProxyFile, ProxyRequest } from "./types";
import { uid } from "./utils";

/**
 * Files picked for request bodies, kept in memory for this tab only. Drafts
 * and collections save just a FileRef, because localStorage can't hold
 * files.
 */
const files = new Map<string, Blob>();

/** A picked file can't be sent (gone after a reload, or too big). */
export class FileError extends Error {}

/** The most file data one request can send, in bytes. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

export function putFile(file: File): FileRef {
  const ref: FileRef = {
    id: uid(),
    name: file.name,
    size: file.size,
    type: file.type,
  };
  files.set(ref.id, file);
  return ref;
}

/**
 * A file named by an import (a path, or a field name) without its bytes. It
 * shows as "choose again" until a file is picked.
 */
export function namedFileRef(path: string): FileRef {
  return {
    id: uid(),
    name: path.split(/[\\/]/).pop() || "file",
    size: 0,
    type: "",
  };
}

/** Whether a file's bytes are still here (false after a reload). */
export const hasFile = (ref: FileRef | undefined): boolean =>
  !!ref && files.has(ref.id);

/** For tests. */
export function putBlob(id: string, blob: Blob): void {
  files.set(id, blob);
}

/** Base64 of some bytes, in chunks so big files don't overflow the stack. */
export function toBase64(bytes: Uint8Array): string {
  let bin = "";
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK)
    bin += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  return btoa(bin);
}

async function withData(f: ProxyFile): Promise<ProxyFile> {
  const blob = files.get(f.fileId);
  if (!blob)
    throw new FileError(
      `Choose "${f.filename}" again: picked files aren't kept after a reload.`,
    );
  return {
    ...f,
    base64: toBase64(new Uint8Array(await blob.arrayBuffer())),
  };
}

/**
 * Add the bytes of the request's files, ready to send to the proxy. Throws
 * with a readable message if a file is gone or they're too big together.
 */
export async function attachFileData(r: ProxyRequest): Promise<ProxyRequest> {
  const body = r.body;
  const refs =
    body?.type === "binary"
      ? [body.file]
      : body?.type === "form-data"
        ? (body.files ?? [])
        : [];
  if (!refs.length) return r;
  const total = refs.reduce((n, f) => n + (files.get(f.fileId)?.size ?? 0), 0);
  if (total > MAX_UPLOAD_BYTES)
    throw new FileError(
      `Files over ${MAX_UPLOAD_BYTES / 1024 / 1024} MB can't be sent through the proxy.`,
    );
  if (body?.type === "binary")
    return { ...r, body: { ...body, file: await withData(body.file) } };
  if (body?.type === "form-data")
    return {
      ...r,
      body: { ...body, files: await Promise.all(refs.map(withData)) },
    };
  return r;
}
