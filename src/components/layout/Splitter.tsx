import { useRef } from "react";
import { clampSize, splitterKey } from "@/lib/layout";
import { cn } from "@/lib/utils";

/**
 * A draggable divider, also usable from the keyboard: arrow keys move it,
 * Home and End go to its limits, and Enter or a double-click resets it.
 */
export default function Splitter({
  axis,
  label,
  value,
  limits,
  step,
  fromPointer,
  onChange,
}: {
  /** The direction it moves in. */
  axis: "x" | "y";
  label: string;
  value: number;
  limits: { min: number; max: number; initial: number };
  /** How far one arrow key press moves it. */
  step: number;
  /** The size that puts the divider under the pointer. */
  fromPointer: (e: React.PointerEvent) => number;
  onChange: (value: number) => void;
}) {
  const dragging = useRef(false);

  const stop = () => {
    dragging.current = false;
    document.body.style.cursor = "";
    document.body.style.userSelect = "";
  };

  return (
    <div
      role="separator"
      tabIndex={0}
      // A divider that moves left and right is a vertical line.
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={value}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault(); // no text selection
        e.currentTarget.focus();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        document.body.style.cursor = axis === "x" ? "col-resize" : "row-resize";
        document.body.style.userSelect = "none";
      }}
      onPointerMove={(e) => {
        if (dragging.current) onChange(clampSize(fromPointer(e), limits));
      }}
      onLostPointerCapture={stop}
      onDoubleClick={() => onChange(limits.initial)}
      onKeyDown={(e) => {
        const next = splitterKey(e.key, axis, value, limits, step);
        if (next === null) return;
        e.preventDefault();
        onChange(next);
      }}
      className={cn(
        "shrink-0 touch-none bg-line transition-colors outline-none hover:bg-brand-500 focus-visible:bg-brand-500",
        axis === "x" ? "w-1 cursor-col-resize" : "h-1 cursor-row-resize",
      )}
    />
  );
}
