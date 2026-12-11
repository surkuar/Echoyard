"use client";

import { useEffect, useRef, useState } from "react";
import { findNode } from "@/lib/tree";
import { useAppStore } from "@/store/useAppStore";
import SaveDialog from "./SaveDialog";

/**
 * Asks what to do with unsaved edits before a tab is closed (see
 * `pendingClose` in the store). The tab is made active first, so its edits
 * are the open draft's.
 */
export default function UnsavedChangesDialog() {
  const pending = useAppStore((s) => s.pendingClose);
  const draft = useAppStore((s) => s.draft);
  const collections = useAppStore((s) => s.collections);
  const saveDraft = useAppStore((s) => s.saveDraft);
  const continueOpen = useAppStore((s) => s.confirmClose);
  const cancelOpen = useAppStore((s) => s.cancelClose);
  const [savingAs, setSavingAs] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);

  const open = pending !== null && !savingAs;
  useEffect(() => {
    const d = dialogRef.current;
    if (!d) return;
    if (open && !d.open) d.showModal();
    if (!open && d.open) d.close();
  }, [open]);

  const linked =
    !!draft.savedId && findNode(collections, draft.savedId)?.type === "request";

  const save = () => {
    if (linked) {
      saveDraft();
      continueOpen();
    } else setSavingAs(true);
  };

  return (
    <>
      <dialog
        ref={dialogRef}
        onCancel={(e) => {
          e.preventDefault();
          cancelOpen();
        }}
        aria-label="Unsaved changes"
        className="m-auto w-[min(26rem,92vw)] rounded-lg border border-line bg-raised p-4 text-fg shadow-2xl backdrop:bg-black/50"
      >
        <h2 className="font-semibold">Save changes to “{draft.name}”?</h2>
        <p className="mt-1 text-sm text-muted">
          {linked
            ? "This request has changes that aren't saved."
            : "This request isn't saved to a collection."}{" "}
          They will be lost if you don&apos;t save them.
        </p>
        <div className="mt-4 flex justify-end gap-2 text-sm">
          <button
            onClick={cancelOpen}
            className="rounded-md border border-line-strong px-3 py-1.5"
          >
            Cancel
          </button>
          <button
            onClick={continueOpen}
            className="rounded-md border border-line-strong px-3 py-1.5 text-rose-600 dark:text-rose-400"
          >
            Close without saving
          </button>
          <button
            autoFocus
            onClick={save}
            className="rounded-md bg-brand-500 px-3 py-1.5 font-medium text-white hover:bg-brand-600"
          >
            {linked ? "Save" : "Save…"}
          </button>
        </div>
      </dialog>
      {savingAs && (
        <SaveDialog
          open
          onSaved={continueOpen}
          onClose={() => {
            setSavingAs(false);
            cancelOpen();
          }}
        />
      )}
    </>
  );
}
