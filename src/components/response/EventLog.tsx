"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { parseSse, type SseEvent } from "@/lib/sse";
import type { ProxyResponse, StreamEnd } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Only the latest are drawn: a long stream has too many. */
const SHOWN = 500;

const ENDED: Record<StreamEnd, string> = {
  closed: "The stream ended",
  limit: "Stopped at the time limit",
  size: "Stopped at the size limit",
  cancelled: "Cancelled",
  error: "The connection broke",
};

/** Data laid out, when it is a JSON object or array. */
function formatted(data: string): string | undefined {
  if (!/^\s*[[{]/.test(data)) return undefined;
  try {
    return JSON.stringify(JSON.parse(data), null, 2);
  } catch {
    return undefined;
  }
}

function Row({ event, at }: { event: SseEvent; at?: number }) {
  const [open, setOpen] = useState(false);
  const json = open ? formatted(event.data) : undefined;
  return (
    <li className="border-b border-line-faint">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        className="flex w-full items-start gap-2 px-3 py-1 text-left hover:bg-hover"
      >
        <span className="tabular w-16 shrink-0 text-right text-subtle">
          {at === undefined ? "" : `${at} ms`}
        </span>
        <span className="w-24 shrink-0 truncate font-semibold text-syn-key">
          {event.event}
        </span>
        {event.id && <span className="shrink-0 text-muted">id {event.id}</span>}
        <span
          className={cn(
            "min-w-0 flex-1",
            open ? "break-all whitespace-pre-wrap" : "truncate",
          )}
        >
          {json ?? event.data}
        </span>
      </button>
    </li>
  );
}

/** A text/event-stream response, event by event (#92). */
export default function EventLog({ result }: { result: ProxyResponse }) {
  // A live stream comes parsed; a saved one is parsed once.
  const live = result.stream?.events;
  const body = live ? "" : result.body;
  const parsed = useMemo(() => (body ? parseSse(body) : []), [body]);
  const events = live ?? parsed;
  const ended = result.stream?.ended;
  const [raw, setRaw] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const first = Math.max(0, events.length - SHOWN);

  // Stay at the newest event unless the user has scrolled up.
  useEffect(() => {
    const el = box.current;
    if (el && follow.current && !ended) el.scrollTop = el.scrollHeight;
  }, [events.length, ended]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-3 border-b border-line px-3 py-1 text-xs text-muted">
        <span role="status">
          {ended ? ENDED[ended] : "Streaming…"} · {events.length}{" "}
          {events.length === 1 ? "event" : "events"}
        </span>
        <button
          onClick={() => setRaw((r) => !r)}
          aria-pressed={raw}
          className="ml-auto rounded border border-line-strong px-1.5 hover:bg-hover"
        >
          Raw
        </button>
      </div>
      <div
        ref={box}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current =
            el.scrollHeight - el.scrollTop - el.clientHeight < 40;
        }}
        className="min-h-0 flex-1 overflow-auto font-mono text-xs"
      >
        {raw ? (
          <pre className="px-3 py-2 break-all whitespace-pre-wrap">
            {result.body}
          </pre>
        ) : (
          <>
            {first > 0 && (
              <p className="px-3 py-1 text-muted">
                {first} earlier events are in Raw.
              </p>
            )}
            <ol aria-label="Events">
              {events.slice(first).map((event, i) => (
                <Row
                  key={first + i}
                  event={event}
                  at={result.stream?.times[first + i]}
                />
              ))}
            </ol>
          </>
        )}
      </div>
    </div>
  );
}
