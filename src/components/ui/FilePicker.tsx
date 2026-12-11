"use client";

import { useRef } from "react";
import { AlertTriangle, Paperclip } from "lucide-react";
import { hasFile, putFile } from "@/lib/fileStore";
import type { FileRef } from "@/lib/types";
import { cn, formatBytes } from "@/lib/utils";

/**
 * Pick a file for a request body. Shows the chosen file's name and size, or
 * a warning when it has to be chosen again (files aren't kept after a reload).
 */
export default function FilePicker({
  file,
  onChange,
  label,
  className,
}: {
  file: FileRef | undefined;
  onChange: (file: FileRef) => void;
  label: string;
  className?: string;
}) {
  const input = useRef<HTMLInputElement>(null);
  const missing = !!file && !hasFile(file);
  return (
    <div className={cn("flex min-w-0 items-center gap-2", className)}>
      <input
        ref={input}
        type="file"
        aria-label={label}
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) onChange(putFile(f));
          e.target.value = "";
        }}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        className="flex shrink-0 items-center gap-1 rounded border border-line-strong px-1.5 py-0.5 text-xs hover:bg-hover"
      >
        <Paperclip className="h-3 w-3" />
        {file ? "Change" : "Choose file"}
      </button>
      {file && (
        <span
          className={cn(
            "flex min-w-0 items-center gap-1 truncate font-mono text-xs",
            missing ? "text-amber-700 dark:text-amber-400" : "text-fg",
          )}
          title={
            missing
              ? "Picked files aren't kept after a reload. Choose it again to send it."
              : file.name
          }
        >
          {missing && <AlertTriangle className="h-3 w-3 shrink-0" />}
          <span className="truncate">{file.name}</span>
          {!missing && (
            <span className="shrink-0 text-subtle">
              {formatBytes(file.size)}
            </span>
          )}
          {missing && <span className="shrink-0">· choose again</span>}
        </span>
      )}
    </div>
  );
}
