"use client";

import { useState } from "react";
import { Loader2, Save, Send } from "lucide-react";
import { HTTP_METHODS, type HttpMethod } from "@/lib/types";
import { cn, METHOD_COLORS } from "@/lib/utils";
import { useAppStore } from "@/store/useAppStore";

const TABS = ["Params", "Auth", "Headers", "Body"] as const;
type Tab = (typeof TABS)[number];

export default function RequestPane() {
  const draft = useAppStore((s) => s.draft);
  const updateDraft = useAppStore((s) => s.updateDraft);
  const send = useAppStore((s) => s.send);
  const sending = useAppStore((s) => s.sending);
  const [tab, setTab] = useState<Tab>("Params");

  return (
    <div className="flex h-full flex-col">
      <form
        className="flex gap-2 p-3"
        onSubmit={(e) => {
          e.preventDefault();
          void send();
        }}
      >
        <div className="flex min-w-0 flex-1 overflow-hidden rounded-md border border-zinc-300 focus-within:border-orange-500 dark:border-zinc-700">
          <select
            value={draft.method}
            onChange={(e) =>
              updateDraft({ method: e.target.value as HttpMethod })
            }
            aria-label="HTTP method"
            className={cn(
              "w-28 shrink-0 border-r border-zinc-300 bg-zinc-50 px-2 text-sm font-bold outline-none dark:border-zinc-700 dark:bg-zinc-900",
              METHOD_COLORS[draft.method],
            )}
          >
            {HTTP_METHODS.map((m) => (
              <option key={m} value={m} className={METHOD_COLORS[m]}>
                {m}
              </option>
            ))}
          </select>
          <input
            value={draft.url}
            onChange={(e) => updateDraft({ url: e.target.value })}
            placeholder="Enter a URL, e.g. https://api.example.com/users"
            aria-label="Request URL"
            spellCheck={false}
            className="min-w-0 flex-1 bg-transparent px-3 py-2 font-mono text-sm outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={sending || !draft.url.trim()}
          className="flex items-center gap-1.5 rounded-md bg-orange-500 px-4 text-sm font-medium text-white hover:bg-orange-600 disabled:opacity-60"
        >
          {sending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <Send className="h-4 w-4" />
          )}
          Send
        </button>
        <button
          type="button"
          disabled
          title="Saving to collections arrives in step 3"
          className="flex items-center gap-1.5 rounded-md border border-zinc-300 px-3 text-sm disabled:opacity-50 dark:border-zinc-700"
        >
          <Save className="h-4 w-4" />
          Save
        </button>
      </form>

      <div className="flex gap-4 border-b border-zinc-200 px-3 text-sm dark:border-zinc-800">
        {TABS.map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={cn(
              "-mb-px py-2",
              tab === t
                ? "border-b-2 border-orange-500 font-medium"
                : "text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200",
            )}
          >
            {t}
          </button>
        ))}
      </div>

      <div className="flex flex-1 items-center justify-center overflow-auto p-4 text-sm text-zinc-500">
        The {tab} editor is built in step 2.
      </div>
    </div>
  );
}
