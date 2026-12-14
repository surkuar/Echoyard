"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { findNode, findPath } from "@/lib/tree";
import type { AuthConfig, CollectionFolder } from "@/lib/types";
import { useAppStore } from "@/store/useAppStore";
import AuthFields from "@/components/request/AuthFields";

/** Edit the auth a folder or collection gives its Inherit requests (#54). */
export default function FolderAuthDialog() {
  const id = useAppStore((s) => s.folderAuthId);
  const close = useAppStore((s) => s.editFolderAuth);
  const collections = useAppStore((s) => s.collections);
  const node = id ? findNode(collections, id) : undefined;
  const folder = node?.type === "folder" ? node : undefined;
  return folder ? (
    <Dialog
      key={folder.id}
      folder={folder}
      isCollection={findPath(collections, folder.id)?.length === 0}
      onClose={() => close(null)}
    />
  ) : null;
}

function Dialog({
  folder,
  isCollection,
  onClose,
}: {
  folder: CollectionFolder;
  isCollection: boolean;
  onClose: () => void;
}) {
  const setFolderAuth = useAppStore((s) => s.setFolderAuth);
  const ref = useRef<HTMLDialogElement>(null);
  const [auth, setAuth] = useState<AuthConfig>(
    () =>
      structuredClone(folder.auth) ??
      (isCollection ? { type: "none" } : { type: "inherit" }),
  );

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const kind = isCollection ? "collection" : "folder";
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      aria-label={`Auth for ${folder.name}`}
      className="m-auto w-[min(34rem,92vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <form
        method="dialog"
        className="flex flex-col gap-4 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          setFolderAuth(folder.id, auth);
          onClose();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">
            Auth for {kind} &ldquo;{folder.name}&rdquo;
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 hover:bg-hover"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <p className="text-sm text-muted">
          Requests in this {kind} whose auth is set to Inherit use this, unless
          a folder closer to them sets its own.
        </p>
        <AuthFields
          auth={auth}
          onChange={setAuth}
          stashKey={folder.id}
          types={
            isCollection
              ? ["none", "bearer", "basic", "digest", "apikey", "awsv4"]
              : [
                  "inherit",
                  "none",
                  "bearer",
                  "basic",
                  "digest",
                  "apikey",
                  "awsv4",
                ]
          }
        >
          {auth.type === "inherit" && (
            <p className="text-sm text-muted">
              This folder passes on the auth of the folder or collection it is
              in.
            </p>
          )}
          {auth.type === "none" && (
            <p className="text-sm text-muted">
              Requests that inherit from this {kind} are sent without auth.
            </p>
          )}
        </AuthFields>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 text-sm hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700"
          >
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
