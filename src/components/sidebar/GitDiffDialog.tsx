"use client";

import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import TextDiff from "@/components/ui/TextDiff";
import type { GitChange, GitDiff } from "@/lib/git/types";
import { readError } from "@/store/workspaceSync";

/** A changed file as last committed, next to how it is now (#143). */
export default function GitDiffDialog({
  change,
  onClose,
}: {
  change: GitChange;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [diff, setDiff] = useState<GitDiff | { error: string }>();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  useEffect(() => {
    const stop = new AbortController();
    const load = async () => {
      const res = await fetch(
        `/api/git/diff?path=${encodeURIComponent(change.path)}`,
        { cache: "no-store", signal: stop.signal },
      );
      if (!res.ok) throw new Error(await readError(res));
      return (await res.json()) as GitDiff;
    };
    load()
      .catch((err: Error) => ({ error: err.message }))
      .then((result) => {
        if (!stop.signal.aborted) setDiff(result);
      });
    return () => stop.abort();
  }, [change.path]);

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      aria-label={`Changes to ${change.name}`}
      className="m-auto h-[88vh] w-[min(75rem,96vw)] rounded-lg border border-line bg-raised text-fg shadow-2xl backdrop:bg-black/50 open:flex open:flex-col"
    >
      <div className="flex items-center gap-3 border-b border-line px-3 py-2">
        <h2 className="shrink-0 font-semibold">{change.name}</h2>
        <code className="min-w-0 flex-1 truncate text-xs text-muted">
          {change.path}
        </code>
        <button
          onClick={onClose}
          aria-label="Close"
          className="rounded p-1 text-muted hover:bg-hover hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="grid grid-cols-2 border-b border-line text-xs text-muted">
        <p className="px-3 py-1.5">
          Last commit{change.status === "added" && " (not there yet)"}
        </p>
        <p className="px-3 py-1.5">
          Now{change.status === "deleted" && " (deleted)"}
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {!diff ? (
          <p role="status" className="p-4 text-sm text-muted">
            Loading…
          </p>
        ) : "error" in diff ? (
          <p role="alert" className="p-4 text-sm">
            {diff.error}
          </p>
        ) : (
          <TextDiff
            left={diff.before}
            right={diff.after}
            leftLabel="Last commit"
            rightLabel="Now"
          />
        )}
      </div>
    </dialog>
  );
}
