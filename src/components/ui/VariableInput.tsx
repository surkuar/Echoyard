"use client";

import { useRef, useState } from "react";
import {
  segmentVariables,
  type TextSegment,
  type VariableMap,
} from "@/lib/variables";
import { cn } from "@/lib/utils";

interface Props {
  value: string;
  onChange: (value: string) => void;
  variables: VariableMap;
  placeholder?: string;
  "aria-label": string;
  className?: string;
}

const text = "px-3 py-2 font-mono text-sm whitespace-pre";

/**
 * A text input that colours {{variables}}: green when the active environment
 * defines them, red when it doesn't. Hovering a variable shows its value.
 *
 * The input's own text is transparent; a mirror layer on top draws the
 * coloured text, scrolled in step with the input.
 * Hovering shows a variable's value.
 */
export default function VariableInput({
  value,
  onChange,
  variables,
  placeholder,
  className,
  ...rest
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [scroll, setScroll] = useState(0);
  const [hover, setHover] = useState<{
    x: number;
    y: number;
    variable: NonNullable<TextSegment["variable"]>;
  } | null>(null);
  const segments = segmentVariables(value, variables);

  return (
    <div className={cn("relative min-w-0 flex-1 overflow-hidden", className)}>
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onScroll={(e) => setScroll(e.currentTarget.scrollLeft)}
        onSelect={(e) => setScroll(e.currentTarget.scrollLeft)}
        placeholder={placeholder}
        aria-label={rest["aria-label"]}
        spellCheck={false}
        autoComplete="off"
        className={cn(
          text,
          "relative w-full bg-transparent text-transparent caret-fg outline-none placeholder:text-subtle",
        )}
      />
      <div
        aria-hidden
        className={cn(
          text,
          "pointer-events-none absolute inset-0 overflow-hidden",
        )}
      >
        <div style={{ transform: `translateX(${-scroll}px)` }}>
          {segments.map((s, i) =>
            s.variable ? (
              <span
                key={i}
                className={cn(
                  "pointer-events-auto cursor-text rounded-sm",
                  s.variable.resolved
                    ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400"
                    : "bg-rose-500/15 text-rose-700 dark:text-rose-400",
                )}
                onMouseEnter={(e) => {
                  const r = e.currentTarget.getBoundingClientRect();
                  setHover({
                    x: r.left,
                    y: r.bottom + 4,
                    variable: s.variable!,
                  });
                }}
                onMouseLeave={() => setHover(null)}
                onMouseDown={(e) => {
                  e.preventDefault();
                  inputRef.current?.focus();
                }}
              >
                {s.text}
              </span>
            ) : (
              <span key={i}>{s.text}</span>
            ),
          )}
        </div>
      </div>
      {hover && (
        // Fixed so it isn't clipped by the input's overflow.
        <div
          role="tooltip"
          style={{ left: hover.x, top: hover.y }}
          className="fixed z-50 max-w-sm rounded-md border border-line bg-raised px-2 py-1 text-xs text-fg shadow-float"
        >
          {hover.variable.dynamic ? (
            <>
              <span className="font-mono">{hover.variable.name}</span>
              <span className="text-muted">
                {" "}
                · {hover.variable.dynamic}, new each time you send
              </span>
            </>
          ) : hover.variable.resolved ? (
            <>
              <span className="text-muted">{hover.variable.name} = </span>
              <span className="font-mono break-all">
                {hover.variable.value || "(empty)"}
              </span>
            </>
          ) : (
            <span>
              <b>{hover.variable.name}</b> is not defined in the active
              environment
            </span>
          )}
        </div>
      )}
    </div>
  );
}
