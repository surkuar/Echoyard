"use client";

import { useRef, useState } from "react";
import {
  applyVariableCompletion,
  completeVariable,
  describeSource,
  segmentVariables,
  variableNames,
  type TextSegment,
  type VariableCompletion,
  type VariableMap,
} from "@/lib/variables";
import { cn } from "@/lib/utils";

interface Props {
  value: string;
  onChange: (value: string) => void;
  variables: VariableMap;
  placeholder?: string;
  "aria-label": string;
  /** Classes for the wrapper, e.g. a border. */
  className?: string;
  /** "md" for the URL bar, "form" for form fields, "sm" for table cells. */
  size?: "md" | "form" | "sm";
  /** Id of a <datalist> with suggestions. */
  list?: string;
}

const SIZES = {
  md: "px-3 py-2 text-sm",
  form: "px-2.5 py-1.5 text-sm",
  sm: "px-2 py-1.5 text-xs",
};

/**
 * A text input that colours {{variables}}: green when a scope in `variables`
 * defines them, red when none does. Hovering a variable shows its value and
 * where it comes from.
 * Typing `{{` offers the variable names.
 *
 * The input's own text is transparent; a mirror layer on top draws the
 * coloured text, scrolled in step with the input.
 */
export default function VariableInput({
  value,
  onChange,
  variables,
  placeholder,
  className,
  size = "md",
  list,
  ...rest
}: Props) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [scroll, setScroll] = useState(0);
  const [hover, setHover] = useState<{
    x: number;
    y: number;
    variable: NonNullable<TextSegment["variable"]>;
  } | null>(null);
  const [menu, setMenu] = useState<
    (VariableCompletion & { index: number; x: number; y: number }) | null
  >(null);
  const segments = segmentVariables(value, variables);
  const text = cn(SIZES[size], "font-mono whitespace-pre");

  const updateMenu = (el: HTMLInputElement) => {
    const caret = el.selectionStart ?? el.value.length;
    const c =
      el.selectionEnd === caret
        ? completeVariable(el.value, caret, variableNames(variables))
        : null;
    if (!c) return setMenu(null);
    const r = el.getBoundingClientRect();
    setMenu((m) => ({
      ...c,
      // Keep the highlighted option while the same names are offered.
      index:
        m && m.options.join() === c.options.join()
          ? Math.min(m.index, c.options.length - 1)
          : 0,
      x: r.left,
      y: r.bottom + 2,
    }));
  };

  const accept = (name: string) => {
    if (!menu) return;
    const next = applyVariableCompletion(value, menu, name);
    onChange(next.text);
    setMenu(null);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.caret, next.caret);
      setScroll(el.scrollLeft);
    });
  };

  const menuId = `${rest["aria-label"].replace(/\W+/g, "-")}-variables`;

  return (
    <div className={cn("relative min-w-0 flex-1 overflow-hidden", className)}>
      <input
        ref={inputRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          updateMenu(e.currentTarget);
        }}
        onKeyDown={(e) => {
          if (!menu) return;
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            const step = e.key === "ArrowDown" ? 1 : -1;
            const n = menu.options.length;
            setMenu({ ...menu, index: (menu.index + step + n) % n });
          } else if (e.key === "Enter" || e.key === "Tab") {
            e.preventDefault();
            accept(menu.options[menu.index]);
          } else if (e.key === "Escape") {
            e.preventDefault();
            setMenu(null);
          }
        }}
        onClick={(e) => updateMenu(e.currentTarget)}
        onBlur={() => setMenu(null)}
        onScroll={(e) => setScroll(e.currentTarget.scrollLeft)}
        onSelect={(e) => setScroll(e.currentTarget.scrollLeft)}
        placeholder={placeholder}
        aria-label={rest["aria-label"]}
        aria-autocomplete="list"
        aria-expanded={menu !== null}
        aria-controls={menu ? menuId : undefined}
        aria-activedescendant={menu ? `${menuId}-${menu.index}` : undefined}
        role="combobox"
        list={list}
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
      {menu && (
        // Fixed so it isn't clipped by the input's overflow.
        <ul
          id={menuId}
          role="listbox"
          aria-label="Variables"
          style={{ left: menu.x, top: menu.y }}
          className="fixed z-50 max-h-60 min-w-48 overflow-auto rounded-md border border-line bg-raised py-1 text-xs shadow-float"
        >
          {menu.options.map((name, i) => (
            <li
              key={name}
              id={`${menuId}-${i}`}
              role="option"
              aria-selected={i === menu.index}
              onMouseDown={(e) => {
                e.preventDefault();
                accept(name);
              }}
              onMouseEnter={() => setMenu({ ...menu, index: i })}
              className={cn(
                "flex cursor-pointer items-baseline justify-between gap-4 px-2.5 py-1",
                i === menu.index && "bg-brand-500/10",
              )}
            >
              <span className="font-mono text-fg">{name}</span>
              <span className="max-w-48 truncate text-subtle">
                {Object.prototype.hasOwnProperty.call(variables, name)
                  ? variables[name] || "(empty)"
                  : "dynamic"}
              </span>
            </li>
          ))}
        </ul>
      )}
      {hover && !menu && (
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
              {hover.variable.source && (
                <span className="block text-subtle">
                  from {describeSource(hover.variable.source)}
                </span>
              )}
            </>
          ) : (
            <span>
              <b>{hover.variable.name}</b> is not defined
            </span>
          )}
        </div>
      )}
    </div>
  );
}
