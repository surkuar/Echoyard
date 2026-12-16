"use client";

import { useEffect, useRef, useState } from "react";
import { useAppStore } from "@/store/useAppStore";

/** Name the response and keep it with its request (#88). */
export default function SaveExampleDialog({
  suggested,
  onClose,
}: {
  suggested: string;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const saved = useAppStore((s) => !!s.draft.savedId);
  const [name, setName] = useState(suggested);
  const [error, setError] = useState<string>();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label="Save as example"
      className="m-auto w-[min(26rem,92vw)] rounded-lg border border-line bg-raised p-4 text-fg shadow-2xl backdrop:bg-black/50"
    >
      <form
        className="flex flex-col gap-3 text-sm"
        onSubmit={(e) => {
          e.preventDefault();
          try {
            useAppStore.getState().saveExample(name);
            onClose();
          } catch (err) {
            setError((err as Error).message);
          }
        }}
      >
        <h2 className="font-semibold">Save as example</h2>
        <label className="flex flex-col gap-1">
          Name
          <input
            className="rounded-md border border-line-strong bg-panel px-2 py-1.5 outline-none focus:border-brand-500"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoFocus
          />
        </label>
        <p className="text-xs text-muted">
          The body is kept as it is, and goes into exports and workspace files.
          Check it for tokens or personal data.
        </p>
        {!saved && (
          <p className="text-xs text-muted">
            Save the request too, to see its examples in Collections.
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs text-rose-600 dark:text-rose-400">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-md px-3 py-1.5 hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-md bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-500"
          >
            Save example
          </button>
        </div>
      </form>
    </dialog>
  );
}
