"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeftRight, X } from "lucide-react";
import { MergeView } from "@codemirror/merge";
import { json } from "@codemirror/lang-json";
import { EditorState } from "@codemirror/state";
import { EditorView, lineNumbers } from "@codemirror/view";
import { codeHighlight } from "@/components/ui/CodeEditor";
import { comparableBody, compareHeaders } from "@/lib/compare";
import { loadResponse } from "@/lib/responseStore";
import type { HistoryEntry, ProxyResult } from "@/lib/types";
import { cn, statusColor } from "@/lib/utils";
import { CURRENT_RESPONSE, useAppStore } from "@/store/useAppStore";

function entryLabel(h: HistoryEntry): string {
  const when = new Date(h.sentAt).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    second: "2-digit",
  });
  return `${h.request.method} ${h.request.url} · ${h.error ? "Error" : h.status} · ${when}`;
}

/** The response chosen on one side; null while it loads or if it's gone. */
function useSide(choice: string): ProxyResult | null | undefined {
  const current = useAppStore((s) => s.result);
  const history = useAppStore((s) => s.history);
  const [loaded, setLoaded] = useState<{
    id: string;
    result: ProxyResult | undefined;
  }>();
  const entry = history.find((h) => h.id === choice);

  useEffect(() => {
    if (!entry || entry.error) return;
    let stale = false;
    void loadResponse(entry.id).then((result) => {
      if (!stale) setLoaded({ id: entry.id, result });
    });
    return () => {
      stale = true;
    };
  }, [entry]);

  if (choice === CURRENT_RESPONSE) return current ?? undefined;
  if (!entry) return undefined;
  if (entry.error)
    return { ok: false, error: entry.error, timeMs: entry.timeMs ?? 0 };
  return loaded?.id === choice ? loaded.result : null;
}

/** Two read-only bodies with their differences marked. */
function BodyDiff({
  left,
  right,
  isJson,
}: {
  left: string;
  right: string;
  isJson: boolean;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const extensions = [
      lineNumbers(),
      codeHighlight,
      EditorView.lineWrapping,
      EditorState.readOnly.of(true),
      EditorView.editable.of(false),
      ...(isJson ? [json()] : []),
    ];
    const side = (doc: string, label: string) => ({
      doc,
      extensions: [
        ...extensions,
        EditorView.contentAttributes.of({ "aria-label": label }),
      ],
    });
    const view = new MergeView({
      a: side(left, "Left body"),
      b: side(right, "Right body"),
      parent: ref.current!,
      collapseUnchanged: { margin: 3, minSize: 6 },
      // Gives up on exactness for huge, very different bodies.
      diffConfig: { scanLimit: 500 },
    });
    return () => view.destroy();
  }, [left, right, isJson]);
  return <div ref={ref} className="ey-code ey-merge text-xs" />;
}

function Differences({
  left,
  right,
}: {
  left: ProxyResult;
  right: ProxyResult;
}) {
  if (!left.ok || !right.ok) {
    return (
      <div className="grid grid-cols-2 gap-3 p-3 text-sm">
        {[left, right].map((side, i) => (
          <p key={i}>
            {side.ok
              ? `${side.status} ${side.statusText}`
              : `Request failed: ${side.error}`}
          </p>
        ))}
      </div>
    );
  }
  const headers = compareHeaders(left.headers, right.headers);
  const changed = headers.filter((h) => h.differs).length;
  const a = comparableBody(left);
  const b = comparableBody(right);
  const sameStatus = left.status === right.status;
  return (
    <div className="flex flex-col gap-4 p-3">
      <section aria-label="Status">
        <h3 className="mb-1 text-xs font-semibold text-muted">
          Status: {sameStatus ? "the same" : "different"}
        </h3>
        <div className="grid grid-cols-2 gap-3 text-xs">
          {[left, right].map((side, i) => (
            <p key={i} className="tabular flex items-center gap-2">
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 font-semibold ring-1 ring-inset",
                  statusColor(side.status),
                )}
              >
                {side.status} {side.statusText}
              </span>
              <span className="text-muted">{side.timeMs} ms</span>
            </p>
          ))}
        </div>
      </section>

      <section aria-label="Headers">
        <h3 className="mb-1 text-xs font-semibold text-muted">
          Headers:{" "}
          {changed === 0
            ? "the same"
            : `${changed} ${changed === 1 ? "differs" : "differ"}`}
        </h3>
        <table className="w-full table-fixed font-mono text-xs">
          <tbody>
            {headers.map((h) => (
              <tr
                key={h.name}
                data-differs={h.differs || undefined}
                className={cn(
                  "border-b border-line-faint align-top",
                  h.differs && "bg-amber-500/10",
                )}
              >
                <th scope="row" className="w-1/5 px-2 py-1 text-left">
                  {h.name}
                </th>
                {[h.left, h.right].map((value, i) => (
                  <td
                    key={i}
                    className="px-2 py-1 break-all whitespace-pre-wrap"
                  >
                    {value ?? <span className="text-subtle italic">none</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <section aria-label="Body">
        <h3 className="mb-1 text-xs font-semibold text-muted">
          Body: {a.text === b.text ? "the same" : "different"}
          {(left.cutForHistory || right.cutForHistory) &&
            " (only the first part of a large saved body is compared)"}
        </h3>
        <BodyDiff left={a.text} right={b.text} isJson={a.json && b.json} />
      </section>
    </div>
  );
}

/** Status, headers and body of two responses next to each other (#96). */
export default function CompareDialog() {
  const choice = useAppStore((s) => s.compare);
  return choice ? <Comparison {...choice} /> : null;
}

function Comparison({ left, right }: { left: string; right: string }) {
  const history = useAppStore((s) => s.history);
  const hasCurrent = useAppStore((s) => !!s.result);
  const setCompare = useAppStore((s) => s.setCompare);
  const ref = useRef<HTMLDialogElement>(null);
  const a = useSide(left);
  const b = useSide(right);

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);

  const picker = (value: string, label: string, side: "left" | "right") => (
    <select
      value={value}
      onChange={(e) => setCompare({ left, right, [side]: e.target.value })}
      aria-label={label}
      className="min-w-0 flex-1 rounded-md border border-line-strong bg-panel px-2 py-1 text-xs"
    >
      <option value="">Choose a response…</option>
      {hasCurrent && <option value={CURRENT_RESPONSE}>Current response</option>}
      {history.map((h) => (
        <option key={h.id} value={h.id}>
          {entryLabel(h)}
        </option>
      ))}
    </select>
  );

  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        setCompare(null);
      }}
      aria-label="Compare responses"
      className="m-auto h-[88vh] w-[min(75rem,96vw)] rounded-lg border border-line bg-raised text-fg shadow-2xl backdrop:bg-black/50 open:flex open:flex-col"
    >
      <div className="flex items-center justify-between border-b border-line px-3 py-2">
        <h2 className="font-semibold">Compare responses</h2>
        <button
          onClick={() => setCompare(null)}
          aria-label="Close"
          className="rounded p-1 text-muted hover:bg-hover hover:text-fg"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
      <div className="flex items-center gap-2 border-b border-line px-3 py-2">
        {picker(left, "Left response", "left")}
        <button
          onClick={() => setCompare({ left: right, right: left })}
          aria-label="Swap sides"
          title="Swap sides"
          className="rounded p-1 text-muted hover:bg-hover hover:text-fg"
        >
          <ArrowLeftRight className="h-4 w-4" />
        </button>
        {picker(right, "Right response", "right")}
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {a && b ? (
          <Differences left={a} right={b} />
        ) : (
          <p role="status" className="p-4 text-sm text-muted">
            {a === null || b === null
              ? "Loading…"
              : (left && !a) || (right && !b)
                ? "That response wasn't saved, so it can't be compared. Send the request again."
                : "Choose two responses to compare."}
          </p>
        )}
      </div>
    </dialog>
  );
}
