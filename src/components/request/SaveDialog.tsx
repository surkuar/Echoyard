"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { listFolders } from "@/lib/tree";
import { useAppStore } from "@/store/useAppStore";

const NEW = "__new__";

/** Choose a name and a collection/folder for the open request. */
export default function SaveDialog({
  open,
  onClose,
  onSaved,
}: {
  open: boolean;
  onClose: () => void;
  /** Called after the request was saved (before onClose). */
  onSaved?: () => void;
}) {
  const draftName = useAppStore((s) => s.draft.name);
  const collections = useAppStore((s) => s.collections);
  const addCollection = useAppStore((s) => s.addCollection);
  const saveDraftAs = useAppStore((s) => s.saveDraftAs);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const folders = listFolders(collections);
  const [name, setName] = useState(draftName);
  const [folderId, setFolderId] = useState<string>(folders[0]?.id ?? NEW);
  const [newCollection, setNewCollection] = useState("My collection");

  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const input =
    "w-full rounded-md border border-line-strong bg-transparent px-2.5 py-1.5 text-sm outline-none focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";

  return (
    <dialog
      ref={dialogRef}
      onClose={onClose}
      onClick={(e) => e.target === dialogRef.current && onClose()}
      aria-label="Save request"
      className="m-auto w-[min(28rem,92vw)] rounded-xl border border-line bg-raised p-0 text-fg shadow-2xl backdrop:bg-black/40 backdrop:backdrop-blur-[2px]"
    >
      <form
        method="dialog"
        className="flex flex-col gap-3 p-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          const target =
            folderId === NEW
              ? addCollection(newCollection.trim() || "My collection")
              : folderId;
          saveDraftAs(target, name.trim());
          onSaved?.();
          onClose();
        }}
      >
        <div className="flex items-center justify-between">
          <h2 className="font-semibold">Save request</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded p-1 hover:bg-hover"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">Request name</span>
          <input
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            className={input}
          />
        </label>

        <label className="flex flex-col gap-1 text-sm">
          <span className="text-muted">Save to</span>
          <select
            value={folderId}
            onChange={(e) => setFolderId(e.target.value)}
            className={input}
          >
            {folders.map((f) => (
              <option key={f.id} value={f.id}>
                {f.label}
              </option>
            ))}
            <option value={NEW}>+ New collection…</option>
          </select>
        </label>

        {folderId === NEW && (
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted">Collection name</span>
            <input
              value={newCollection}
              onChange={(e) => setNewCollection(e.target.value)}
              className={input}
            />
          </label>
        )}

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-line-strong px-3 py-1.5 text-sm"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!name.trim()}
            className="rounded-md bg-brand-600 px-3 py-1.5 text-sm font-medium text-white hover:bg-brand-700 disabled:opacity-60"
          >
            Save
          </button>
        </div>
      </form>
    </dialog>
  );
}
