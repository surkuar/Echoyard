"use client";

import { Send, Sparkles } from "lucide-react";
import { beautifyJson } from "@/lib/format";
import type { VariableMap } from "@/lib/variables";
import { useAppStore } from "@/store/useAppStore";
import { useSocketStore } from "@/store/useSocketStore";
import CodeEditor from "@/components/ui/CodeEditor";

/** Write and send a WebSocket message. */
export default function MessageEditor({
  variables,
}: {
  variables: VariableMap;
}) {
  const draft = useAppStore((s) => s.draft);
  const updateDraft = useAppStore((s) => s.updateDraft);
  const send = useSocketStore((s) => s.send);
  const open = useSocketStore((s) => s.sessions[draft.id]?.status === "open");
  const message = draft.message ?? "";
  const json = /^\s*[[{]/.test(message);
  const pretty = json ? beautifyJson(message) : null;

  return (
    <div
      className="flex h-full min-h-40 flex-col gap-2"
      // Before the editor, which would add a line.
      onKeyDownCapture={(e) => {
        if (e.key !== "Enter" || !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        e.stopPropagation();
        void send(draft);
      }}
    >
      <div className="min-h-24 flex-1 overflow-hidden rounded-md border border-line">
        <CodeEditor
          variables={variables}
          value={message}
          onChange={(text) => updateDraft({ message: text || undefined })}
          language={json ? "json" : "text"}
          placeholder={'Text or JSON, e.g. {"type": "ping"}'}
          aria-label="Message"
        />
      </div>
      <div className="flex items-center justify-end gap-2 text-xs">
        {!open && <span className="mr-auto text-muted">Not connected</span>}
        {pretty?.ok && (
          <button
            onClick={() => updateDraft({ message: pretty.text })}
            className="flex items-center gap-1 rounded-md border border-line-strong px-2 py-1 hover:bg-hover"
          >
            <Sparkles className="h-3.5 w-3.5" />
            Beautify
          </button>
        )}
        <button
          onClick={() => void send(draft)}
          disabled={!open || !message}
          title="Send the message (Ctrl/⌘+Enter)"
          className="flex items-center gap-1 rounded-md bg-brand-600 px-3 py-1 font-medium text-white hover:bg-brand-700 disabled:opacity-60"
        >
          <Send className="h-3.5 w-3.5" />
          Send message
        </button>
      </div>
    </div>
  );
}
