"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal } from "lucide-react";
import { cn } from "@/lib/utils";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  /** Tooltip shown on hover, e.g. what the action produces. */
  title?: string;
  onSelect: () => void;
  danger?: boolean;
}

/** A "⋯" button that opens a small dropdown of actions. */
export default function Menu({
  items,
  label,
  className,
}: {
  items: MenuItem[];
  label: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  // Fixed-position tooltip so the sidebar's scroll area doesn't clip it.
  const [tip, setTip] = useState<{ text: string; x: number; y: number }>();
  const baseId = useId();
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div ref={ref} className={cn("relative", className)}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          setOpen((o) => !o);
        }}
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded p-0.5 text-muted hover:bg-selected hover:text-fg"
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {open && (
        <div
          role="menu"
          className="absolute top-full right-0 z-40 mt-1 min-w-48 rounded-md border border-line bg-raised p-1 text-sm shadow-float"
        >
          {items.map((item, i) => (
            <button
              key={item.label}
              role="menuitem"
              aria-describedby={item.title ? `${baseId}-${i}` : undefined}
              onMouseEnter={(e) => {
                if (!item.title) return;
                const r = e.currentTarget.getBoundingClientRect();
                // Beside the item, on the left when there's no room (w-60).
                const width = 240;
                setTip({
                  text: item.title,
                  x:
                    r.right + 8 + width > window.innerWidth
                      ? r.left - 8 - width
                      : r.right + 8,
                  y: r.top + r.height / 2,
                });
              }}
              onMouseLeave={() => setTip(undefined)}
              onClick={(e) => {
                e.stopPropagation();
                setOpen(false);
                item.onSelect();
              }}
              className={cn(
                "flex w-full items-center gap-2 rounded px-3 py-1.5 text-left whitespace-nowrap hover:bg-hover",
                item.danger && "text-rose-600 dark:text-rose-400",
              )}
            >
              {item.icon}
              {item.label}
              {item.title && (
                <span id={`${baseId}-${i}`} className="sr-only">
                  {item.title}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
      {open && tip && (
        <div
          role="tooltip"
          style={{ left: tip.x, top: tip.y }}
          className="pointer-events-none fixed z-50 w-60 -translate-y-1/2 rounded-md border border-line bg-raised px-2.5 py-1.5 text-xs text-fg-soft shadow-float"
        >
          {tip.text}
        </div>
      )}
    </div>
  );
}
