"use client";

import { useEffect, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpFromLine,
  Check,
  File,
  Folder,
  FolderTree,
  GitBranch,
  LoaderCircle,
  RefreshCw,
  Variable,
  X,
} from "lucide-react";
import EmptyState from "@/components/ui/EmptyState";
import type { ChangeStatus, GitChange, GitStatus } from "@/lib/git/types";
import { cn, methodBadge } from "@/lib/utils";
import { useGitStore } from "@/store/useGitStore";
import GitDiffDialog from "./GitDiffDialog";

const POLL_MS = 5000;

const STATUS: Record<
  ChangeStatus,
  { letter: string; label: string; color: string }
> = {
  added: {
    letter: "A",
    label: "Added",
    color: "text-emerald-600 dark:text-emerald-400",
  },
  modified: {
    letter: "M",
    label: "Changed",
    color: "text-amber-600 dark:text-amber-400",
  },
  deleted: {
    letter: "D",
    label: "Deleted",
    color: "text-rose-600 dark:text-rose-400",
  },
  conflict: {
    letter: "!",
    label: "Conflict",
    color: "text-rose-600 dark:text-rose-400",
  },
};

const ICONS = {
  collection: FolderTree,
  folder: Folder,
  environment: Variable,
  file: File,
  request: File,
};

/** Branch, changes, commit, pull and push for the workspace folder (#143). */
export default function GitPanel() {
  const info = useGitStore((s) => s.info);
  const refresh = useGitStore((s) => s.refresh);

  useEffect(() => {
    const look = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    look();
    const poll = setInterval(look, POLL_MS);
    return () => clearInterval(poll);
  }, [refresh]);

  if (!info?.enabled)
    return (
      <EmptyState
        icon={GitBranch}
        title="Git can't use this folder"
        tone="danger"
      >
        <span className="break-words whitespace-pre-wrap">{info?.error}</span>
      </EmptyState>
    );
  return <Repository status={info} />;
}

function Repository({ status }: { status: GitStatus }) {
  const busy = useGitStore((s) => s.busy);
  const notice = useGitStore((s) => s.notice);
  const run = useGitStore((s) => s.run);
  const refresh = useGitStore((s) => s.refresh);
  const dismissNotice = useGitStore((s) => s.dismissNotice);
  const [shown, setShown] = useState<GitChange | null>(null);
  const { branch, upstream, ahead, behind, publishTo } = status;

  const pullHint = upstream
    ? `Pull from ${upstream}`
    : "This branch has no upstream branch to pull from";
  const pushHint = !branch
    ? "No branch is checked out"
    : upstream
      ? `Push to ${upstream}`
      : publishTo
        ? `Publish ${branch} to ${publishTo}`
        : "This repository has no remote to push to";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-2 py-1.5 text-xs">
        <GitBranch className="ml-1 h-3.5 w-3.5 shrink-0 text-brand-500" />
        <span
          aria-label="Current branch"
          title={upstream ? `Tracks ${upstream}` : undefined}
          className="min-w-0 truncate font-medium"
        >
          {branch ?? "No branch"}
        </span>
        {(ahead > 0 || behind > 0) && (
          <span
            className="tabular shrink-0 text-muted"
            title={`${ahead} to push, ${behind} to pull, as of the last fetch`}
          >
            {ahead > 0 && `↑${ahead}`} {behind > 0 && `↓${behind}`}
          </span>
        )}
        <span className="flex-1" />
        <ToolButton
          label="Refresh"
          hint="Look for changes again"
          onClick={() => void refresh()}
        >
          <RefreshCw className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton
          label="Pull"
          hint={pullHint}
          disabled={!!busy || !upstream}
          busy={busy === "pull"}
          onClick={() => void run({ action: "pull" })}
        >
          <ArrowDownToLine className="h-3.5 w-3.5" />
        </ToolButton>
        <ToolButton
          label="Push"
          hint={pushHint}
          disabled={!!busy || !branch || !(upstream || publishTo)}
          busy={busy === "push"}
          onClick={() => void run({ action: "push" })}
        >
          <ArrowUpFromLine className="h-3.5 w-3.5" />
        </ToolButton>
      </div>

      {notice && (
        <div
          role={notice.failed ? "alert" : "status"}
          className={cn(
            "relative m-2 rounded-md border px-2 py-1.5 pr-6 text-xs",
            notice.failed
              ? "border-rose-500/40 bg-rose-500/10"
              : "border-emerald-500/40 bg-emerald-500/10",
          )}
        >
          <pre className="max-h-40 overflow-auto font-mono text-[11px] break-words whitespace-pre-wrap">
            {notice.text}
          </pre>
          <button
            onClick={dismissNotice}
            aria-label="Dismiss"
            className="absolute top-1 right-1 text-muted"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {status.changes.length === 0 ? (
        <EmptyState icon={Check} title="No changes">
          Saved requests and environments that differ from the last commit show
          up here.
        </EmptyState>
      ) : (
        <Changes changes={status.changes} onShow={setShown} />
      )}

      {shown && (
        <GitDiffDialog
          key={shown.path}
          change={shown}
          onClose={() => setShown(null)}
        />
      )}
    </div>
  );
}

function ToolButton({
  label,
  hint,
  disabled,
  busy,
  onClick,
  children,
}: {
  label: string;
  hint: string;
  disabled?: boolean;
  busy?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      aria-label={label}
      title={hint}
      className="shrink-0 rounded p-1 text-muted hover:bg-hover hover:text-fg disabled:opacity-40 disabled:hover:bg-transparent"
    >
      {busy ? <LoaderCircle className="h-3.5 w-3.5 animate-spin" /> : children}
    </button>
  );
}

function Changes({
  changes,
  onShow,
}: {
  changes: GitChange[];
  onShow: (change: GitChange) => void;
}) {
  const busy = useGitStore((s) => s.busy);
  const message = useGitStore((s) => s.message);
  const excluded = useGitStore((s) => s.excluded);
  const setMessage = useGitStore((s) => s.setMessage);
  const setIncluded = useGitStore((s) => s.setIncluded);
  const run = useGitStore((s) => s.run);

  const conflicts = changes.filter((c) => c.status === "conflict").length;
  const chosen = changes.filter(
    (c) => c.status !== "conflict" && !excluded.includes(c.path),
  );
  const ready = !busy && !conflicts && chosen.length > 0 && !!message.trim();
  const commit = () => {
    if (ready)
      void run({
        action: "commit",
        message,
        paths: chosen.map((c) => c.path),
      });
  };

  return (
    <>
      <label className="flex items-center gap-2 px-3 pt-2 pb-1 text-xs text-muted">
        <input
          type="checkbox"
          checked={chosen.length === changes.length}
          onChange={(e) =>
            setIncluded(
              changes.map((c) => c.path),
              e.target.checked,
            )
          }
          aria-label="Include all changes"
          className="accent-brand-500"
        />
        {changes.length === 1 ? "1 change" : `${changes.length} changes`}
      </label>
      <ul aria-label="Changes" className="min-h-0 flex-1 overflow-auto pb-1">
        {changes.map((change) => (
          <ChangeRow
            key={change.path}
            change={change}
            included={!excluded.includes(change.path)}
            onInclude={(on) => setIncluded([change.path], on)}
            onShow={() => onShow(change)}
          />
        ))}
      </ul>
      <div className="flex flex-col gap-2 border-t border-line p-2">
        {conflicts > 0 && (
          <p className="flex gap-1.5 text-xs text-rose-700 dark:text-rose-300">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            Resolve the conflicts in your editor and finish the merge with Git.
          </p>
        )}
        <textarea
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
            e.preventDefault();
            commit();
          }}
          rows={2}
          placeholder="Commit message"
          aria-label="Commit message"
          className="w-full resize-y rounded-md border border-line-strong bg-transparent px-2 py-1.5 text-xs outline-none placeholder:text-subtle focus:border-brand-500"
        />
        <button
          onClick={commit}
          disabled={!ready}
          className="flex items-center justify-center gap-1.5 rounded-md bg-brand-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          {busy === "commit" && (
            <LoaderCircle className="h-3.5 w-3.5 animate-spin" />
          )}
          Commit {chosen.length === 1 ? "1 change" : `${chosen.length} changes`}
        </button>
      </div>
    </>
  );
}

function ChangeRow({
  change,
  included,
  onInclude,
  onShow,
}: {
  change: GitChange;
  included: boolean;
  onInclude: (included: boolean) => void;
  onShow: () => void;
}) {
  const status = STATUS[change.status];
  const badge = change.request && methodBadge(change.request);
  const Icon = ICONS[change.kind];
  // Which collection and folder it is in, to tell equal names apart.
  const parents = change.path.split("/").slice(1, -1);
  if (change.kind === "collection" || change.kind === "folder") parents.pop();
  return (
    <li className="flex items-center gap-2 px-3 py-1 hover:bg-hover">
      <input
        type="checkbox"
        checked={included && change.status !== "conflict"}
        disabled={change.status === "conflict"}
        onChange={(e) => onInclude(e.target.checked)}
        aria-label={`Include ${change.name}`}
        className="accent-brand-500"
      />
      <button
        onClick={onShow}
        title={`${status.label}: ${change.path}`}
        className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs"
      >
        {badge ? (
          <span
            className={cn(
              "w-12 shrink-0 font-mono text-[10px] font-bold",
              badge.color,
            )}
          >
            {badge.label}
          </span>
        ) : (
          <Icon className="h-3.5 w-3.5 shrink-0 text-muted" />
        )}
        <span
          className={cn(
            "min-w-0 truncate",
            change.status === "deleted" && "line-through",
          )}
        >
          {change.name}
        </span>
        <span className="min-w-0 flex-1 truncate text-[11px] text-subtle">
          {parents.join(" / ")}
        </span>
        <span
          aria-label={status.label}
          className={cn("shrink-0 font-mono font-bold", status.color)}
        >
          {status.letter}
        </span>
      </button>
    </li>
  );
}
