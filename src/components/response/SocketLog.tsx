"use client";

import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Info,
  Plug,
  Trash2,
} from "lucide-react";
import { prettyJson } from "@/lib/format";
import { cn, formatBytes } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";
import { type LogEntry, useSocketStore } from "@/store/useSocketStore";
import EmptyState from "@/components/ui/EmptyState";

const ICONS = {
  sent: { icon: ArrowUp, label: "Sent", color: "text-sky-500" },
  received: { icon: ArrowDown, label: "Received", color: "text-emerald-500" },
  info: { icon: Info, label: "Info", color: "text-subtle" },
  error: { icon: AlertTriangle, label: "Error", color: "text-rose-500" },
};

const time = (iso: string) => {
  const d = new Date(iso);
  return `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, "0")}`;
};

function Entry({ entry }: { entry: LogEntry }) {
  const [open, setOpen] = useState(false);
  const { icon: Icon, label, color } = ICONS[entry.kind];
  const message = entry.kind === "sent" || entry.kind === "received";
  return (
    <li className="border-b border-line">
      <button
        onClick={() => message && setOpen((o) => !o)}
        aria-expanded={message ? open : undefined}
        className={cn(
          "flex w-full items-baseline gap-2 px-3 py-1 text-left font-mono text-xs",
          message ? "hover:bg-hover" : "cursor-default",
        )}
      >
        <Icon
          className={cn("h-3 w-3 shrink-0 self-center", color)}
          aria-label={label}
        />
        <span className="shrink-0 text-subtle">{time(entry.at)}</span>
        <span
          className={cn(
            "min-w-0 flex-1",
            message ? "truncate" : "break-words",
            entry.kind === "error" && "text-rose-600 dark:text-rose-400",
            entry.kind === "info" && "text-muted",
          )}
        >
          {entry.binary ? "(binary) " : ""}
          {message ? entry.text.slice(0, 500) : entry.text}
        </span>
        {entry.size !== undefined && (
          <span className="shrink-0 text-subtle">
            {formatBytes(entry.size)}
          </span>
        )}
      </button>
      {open && (
        <pre className="max-h-80 overflow-auto bg-panel px-8 py-2 font-mono text-xs break-all whitespace-pre-wrap">
          {entry.binary ? entry.text : prettyJson(entry.text)}
          {entry.truncated && "\n… (cut: the message is too big to show)"}
        </pre>
      )}
    </li>
  );
}

/** Everything that happened on the open request's WebSocket. */
export default function SocketLog() {
  const id = useAppStore((s) => s.draft.id);
  const grpc = useAppStore((s) => s.draft.kind === "grpc");
  const session = useSocketStore((s) => s.sessions[id]);
  const clear = useSocketStore((s) => s.clear);
  const end = useRef<HTMLDivElement>(null);
  const log = session?.log ?? [];
  const last = log.at(-1)?.id;

  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [last]);

  if (!log.length)
    return (
      <div className="flex h-full">
        <EmptyState icon={Plug} title="No messages yet">
          {grpc
            ? "Choose a method and hit "
            : "Enter a ws:// or wss:// URL and hit "}
          <strong className="text-fg-soft">{grpc ? "Start" : "Connect"}</strong>
          . What you send and receive shows up here.
        </EmptyState>
      </div>
    );

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-line px-3 py-1 text-xs">
        <span className="text-muted" role="status">
          {session?.status === "open"
            ? "Connected"
            : session?.status === "connecting"
              ? "Connecting…"
              : "Not connected"}
        </span>
        <button
          onClick={() => clear(id)}
          className="flex items-center gap-1 rounded px-1.5 py-0.5 text-muted hover:bg-hover hover:text-fg"
        >
          <Trash2 className="h-3.5 w-3.5" />
          Clear
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <ul aria-label="Message log">
          {log.map((e) => (
            <Entry key={e.id} entry={e} />
          ))}
        </ul>
        <div ref={end} />
      </div>
    </div>
  );
}
