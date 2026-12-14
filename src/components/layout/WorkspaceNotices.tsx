"use client";

import { AlertTriangle } from "lucide-react";
import { downloadJson } from "@/lib/download";
import { backupFilename } from "@/lib/formats/backup";
import { useWorkspaceStore } from "@/store/workspaceSync";

/** What the user needs to know about the workspace folder (#51). */
export default function WorkspaceNotices() {
  const error = useWorkspaceStore((s) => s.error);
  const warnings = useWorkspaceStore((s) => s.warnings);
  const setAside = useWorkspaceStore((s) => s.setAside);
  const dismiss = useWorkspaceStore((s) => s.dismissSetAside);
  const amber =
    "border-b border-amber-300 bg-amber-50 px-3 py-1.5 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200";

  return (
    <>
      {error && (
        <div role="alert" className={`flex items-center gap-2 ${amber}`}>
          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
          {error}
        </div>
      )}
      {setAside && (
        <div role="status" className={`flex flex-wrap gap-x-3 ${amber}`}>
          <span>
            The workspace folder replaced collections and environments this
            browser had.
          </span>
          <button
            type="button"
            className="font-medium underline"
            title="A backup file you can restore. It includes secret values, so keep it private."
            onClick={() => downloadJson(backupFilename(), setAside)}
          >
            Download what was replaced
          </button>
          <button type="button" className="underline" onClick={dismiss}>
            Dismiss
          </button>
        </div>
      )}
      {warnings.length > 0 && (
        <details className={amber}>
          <summary className="cursor-pointer">
            {warnings.length === 1
              ? "1 workspace warning"
              : `${warnings.length} workspace warnings`}
          </summary>
          <ul className="mt-1 max-h-32 overflow-auto pl-4">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </details>
      )}
    </>
  );
}
